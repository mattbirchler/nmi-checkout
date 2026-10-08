import { useId, useState } from "react";
import { checkCard } from "../../shared/card";
import type { PublicPortal } from "../../shared/portal";
import { CardBrand, cardBrandName } from "../checkout/CardBrand";
import { sendAction } from "./api";
import { formatExp } from "./format";

type Active = Extract<PublicPortal, { state: "active" }>;

/** "MM / YY" as it is typed: digits only, with the slash put in after the month. */
const shapeExp = (text: string): string => {
  const d = text.replace(/\D/g, "").slice(0, 4);
  return d.length > 2 ? `${d.slice(0, 2)} / ${d.slice(2)}` : d;
};
/** A card number in groups of four, as people read it off the card. */
const shapeNumber = (text: string): string => text.replace(/\D/g, "").slice(0, 19).replace(/(.{4})(?=.)/g, "$1 ");

export function CardSection({ portal, token, preview, onChange }: { portal: Active; token: string; preview?: boolean; onChange: (p: PublicPortal) => void }) {
  const { card } = portal.subscription;
  const [open, setOpen] = useState(false);
  const [number, setNumber] = useState("");
  const [exp, setExp] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const ids = useId();
  const close = () => { setOpen(false); setNumber(""); setExp(""); setErrors({}); };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (preview) return;
    const [expMonth = "", expYear = ""] = exp.split("/").map((p) => p.trim());
    const input = { number, expMonth, expYear };
    const checked = checkCard(input, new Date());
    if (!checked.ok) { setErrors(Object.fromEntries(checked.errors.map((e) => [e.field, e.message]))); return; }
    setBusy(true); setErrors({});
    const r = await sendAction(token, "card", input);
    setBusy(false);
    if (!r.ok) { setErrors(r.errors?.length ? Object.fromEntries(r.errors.map((e) => [e.field, e.message])) : { form: r.error }); return; }
    // The number is dropped from the page as soon as it has been sent.
    close(); onChange(r.portal);
  };

  return (
    <section className="checkout-section manage-section" aria-labelledby={`${ids}-title`}>
      <h2 className="section-title" id={`${ids}-title`}>Payment method</h2>
      <div className="manage-row">
        <p className="manage-card">
          <CardBrand brand={card.brand} />
          <span>{card.last4 ? `${cardBrandName(card.brand)} ending ${card.last4}` : "No card on file"}{card.exp ? `, expires ${formatExp(card.exp)}` : ""}</span>
        </p>
        {portal.actions.changeCard && !open && <button type="button" className="manage-button" onClick={() => setOpen(true)}>Update card</button>}
      </div>
      {open && (
        <form className="manage-panel" onSubmit={save} noValidate>
          <div className="manage-fields">
            <label className="manage-field">
              <span className="manage-label">Card number</span>
              <input className="control" inputMode="numeric" autoComplete="cc-number" placeholder="1234 1234 1234 1234" value={number}
                onChange={(e) => setNumber(shapeNumber(e.target.value))} disabled={busy} aria-invalid={errors.number ? true : undefined} aria-describedby={errors.number ? `${ids}-number` : undefined} />
              {errors.number && <span className="manage-error" id={`${ids}-number`}>{errors.number}</span>}
            </label>
            <label className="manage-field manage-field-short">
              <span className="manage-label">Expiry</span>
              <input className="control" inputMode="numeric" autoComplete="cc-exp" placeholder="MM / YY" value={exp}
                onChange={(e) => setExp(shapeExp(e.target.value))} disabled={busy} aria-invalid={errors.exp ? true : undefined} aria-describedby={errors.exp ? `${ids}-exp` : undefined} />
              {errors.exp && <span className="manage-error" id={`${ids}-exp`}>{errors.exp}</span>}
            </label>
          </div>
          <p className="manage-note">Your card is not charged now. It will be used from your next payment.</p>
          {errors.form && <p className="manage-error" role="alert">{errors.form}</p>}
          <div className="manage-actions">
            <button type="submit" className="manage-button manage-button-primary" disabled={busy}>{busy ? "Saving card" : "Save card"}</button>
            <button type="button" className="manage-button" disabled={busy} onClick={close}>Keep current card</button>
          </div>
        </form>
      )}
    </section>
  );
}
