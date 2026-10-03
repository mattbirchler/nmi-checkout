import { useEffect, useId, useRef, useState } from "react";
import type { PublicCheckout } from "../../shared/public";
import type { FormValues } from "./formState";
import type { useCardFields } from "./useCardFields";
import { Checkbox, Field, shownError } from "./Field";
import { CardBrand, cardBrandName } from "./CardBrand";
import { SurchargeNotice } from "./SurchargeNotice";
import type { Quote } from "./surchargeState";

type CardField = "ccnumber" | "ccexp" | "cvv";

type Props = {
  checkout: PublicCheckout;
  card: ReturnType<typeof useCardFields>;
  /** Static placeholders stand in for the card fields. Collect.js is never loaded. */
  preview: boolean;
  /** A payment is in flight or finished: the card fields cannot be reached. */
  locked: boolean;
  /** Set only where a surcharge can apply: the most a card could carry, and what the card in hand does. */
  surcharge?: { displayPercent: string; shown: Quote; checking: boolean };
  values: FormValues;
  onChange: (patch: Partial<FormValues>) => void;
  errors: Record<string, string>;
  touched: ReadonlySet<string>;
};

const CARD_FIELDS: Record<CardField, { id: string; label: string; placeholder: string; empty: string; invalid: string }> = {
  ccnumber: { id: "card-number", label: "Card number", placeholder: "1234 1234 1234 1234", empty: "Enter your card number", invalid: "Enter a valid card number" },
  ccexp: { id: "card-exp", label: "Expiration date", placeholder: "MM / YY", empty: "Enter the expiration date", invalid: "Enter a valid date" },
  cvv: { id: "card-cvv", label: "Security code", placeholder: "CVC", empty: "Enter the security code", invalid: "Enter a valid code" },
};

/** "1029" becomes "10/29". */
const formatExp = (exp: string) => (/^\d{4}$/.test(exp) ? `${exp.slice(0, 2)}/${exp.slice(2)}` : exp);

function CardFieldBox({ field, card, preview, noteId }: {
  field: CardField; card: Props["card"]; preview: boolean;
  /** A note that goes with this field, read after its label. */
  noteId?: string;
}) {
  const { id, label, placeholder, empty, invalid } = CARD_FIELDS[field];
  const errorId = `${id}-error`;
  const loading = !preview && card.status === "loading";
  const box = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState(false);
  const brand = (!preview && card.lookup?.type) || null;

  // Focus inside the iframe does not reach :focus-within here. Collect.js relays it as bubbling
  // "focus" and "blur" custom events on its iframe element (real focus events do not bubble).
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const on = () => setFocused(true);
    const off = () => setFocused(false);
    // Belt and braces: focus landing anywhere else on the page means this field no longer has it.
    const elsewhere = (e: FocusEvent) => { if (!el.contains(e.target as Node)) setFocused(false); };
    el.addEventListener("focus", on);
    el.addEventListener("blur", off);
    document.addEventListener("focusin", elsewhere);
    return () => {
      el.removeEventListener("focus", on);
      el.removeEventListener("blur", off);
      document.removeEventListener("focusin", elsewhere);
    };
  }, []);

  const raw = card.valid[field] === false ? card.messages[field] ?? "" : "";
  // Collect.js reports problems in its own words. The page says them the way it says its other errors.
  const error = card.valid[field] === false ? (/empty/i.test(raw) ? empty : invalid) : undefined;
  return (
    <div className="field" data-invalid={error ? "" : undefined}>
      <span className="field-label" id={`${id}-label`}>{label}</span>
      <div
        ref={box} className="card-field" data-invalid={error ? "" : undefined} data-loading={loading || undefined}
        data-focused={focused || undefined}
        role="group" aria-labelledby={`${id}-label`} aria-describedby={[error && errorId, noteId].filter(Boolean).join(" ") || undefined}
      >
        {/* Collect.js draws its iframe into this element. React never renders children here. */}
        {preview ? <span className="card-field-placeholder">{placeholder}</span> : <div id={id} className="card-field-frame" />}
        {/* The brand shows as soon as Collect.js has looked the number up. Keyed, so a new mark fades in. */}
        {field === "ccnumber" && (
          <span className="card-field-mark" key={brand ?? "none"} data-known={brand ? "" : undefined}><CardBrand brand={brand} /></span>
        )}
      </div>
      {error && <p className="field-error" id={errorId} role="alert">{error}</p>}
    </div>
  );
}

export function PaymentSection({ checkout, card, preview, locked, surcharge, values, onChange, errors, touched }: Props) {
  const choiceName = useId();
  const noteId = useId();
  const saved = checkout.savedCard;
  const enteringCard = !(saved && values.useSavedCard);
  const failed = !preview && card.status === "failed";

  return (
    <div className="field-stack">
      <Field label="Name on card" name="name" error={shownError(errors, touched, "name")}>
        <input
          className="control" type="text" autoComplete="cc-name" spellCheck={false} autoCapitalize="words" autoCorrect="off" maxLength={100} required
          value={values.name} onChange={(e) => onChange({ name: e.target.value })}
        />
      </Field>

      {saved && (
        <div className="card-choices" role="radiogroup" aria-label="Card">
          <label className="card-choice">
            <input
              type="radio" className="radio" name={choiceName}
              checked={values.useSavedCard} onChange={() => onChange({ useSavedCard: true })}
            />
            <span className="card-choice-text">
              <span className="card-choice-title">{cardBrandName(saved.brand)} ending in {saved.last4}</span>
              {saved.exp && <span className="card-choice-detail">Expires {formatExp(saved.exp)}</span>}
            </span>
            <CardBrand brand={saved.brand} />
          </label>
          <label className="card-choice">
            <input
              type="radio" className="radio" name={choiceName}
              checked={!values.useSavedCard} onChange={() => onChange({ useSavedCard: false })}
            />
            <span className="card-choice-text">
              <span className="card-choice-title">Use a different card</span>
            </span>
          </label>
        </div>
      )}

      {enteringCard && failed && (
        <div className="card-alert" role="alert">
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <path d="M8 1.75 14.75 13.5H1.25z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
            <path d="M8 6.5v3M8 11.4v.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <div>
            <p>Secure card fields couldn't load. Check your connection or disable content blockers for this page.</p>
            <button type="button" className="text-button" onClick={card.retry}>Try again</button>
          </div>
        </div>
      )}

      {/* Stays mounted once Collect.js has drawn into it: hidden, never removed. */}
      <div className="card-fields" hidden={!enteringCard || failed} inert={locked} data-locked={locked || undefined}>
        <CardFieldBox field="ccnumber" card={card} preview={preview} noteId={surcharge ? noteId : undefined} />
        <div className="card-fields-row">
          <CardFieldBox field="ccexp" card={card} preview={preview} />
          <CardFieldBox field="cvv" card={card} preview={preview} />
        </div>
      </div>

      {surcharge && <SurchargeNotice id={noteId} {...surcharge} />}

      {checkout.offerSave && enteringCard && (
        <Checkbox
          label="Save this card for next time" name="saveCard"
          checked={values.saveCard} onChange={(checked) => onChange({ saveCard: checked })}
        />
      )}
    </div>
  );
}
