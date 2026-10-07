import { useId, useMemo } from "react";
import type { PublicCheckout } from "../../shared/public";
import type { Wallet } from "../../shared/config";
import type { FormValues } from "./formState";
import type { PaymentComponent, WalletPayment } from "./usePaymentComponent";
import { paymentAppearance } from "./paymentAppearance";
import { Checkbox, Field, shownError } from "./Field";
import { CardBrand, cardBrandName } from "./CardBrand";

type Props = {
  checkout: PublicCheckout;
  card: PaymentComponent;
  /** Static placeholders stand in for the payment component, which is never loaded. */
  preview: boolean;
  /** A payment is in flight or finished: the card fields cannot be reached. */
  locked: boolean;
  /** The amount to pay before any surcharge, as "25.00". What a wallet shows the customer to approve. */
  amount: string;
  /** A payment the customer has approved in a wallet and not yet finished here, and how to drop it. */
  wallet: WalletPayment | null;
  onDropWallet: () => void;
  values: FormValues;
  onChange: (patch: Partial<FormValues>) => void;
  errors: Record<string, string>;
  touched: ReadonlySet<string>;
};

const PLACEHOLDERS = [
  { id: "card-number", label: "Card number", placeholder: "1234 1234 1234 1234" },
  { id: "card-exp", label: "Expiration date", placeholder: "MM / YY" },
  { id: "card-cvv", label: "Security code", placeholder: "CVC" },
] as const;
const WALLET_NAMES: Record<Wallet, string> = { "apple-pay": "Apple Pay", "google-pay": "Google Pay" };

/** "1029" becomes "10/29". */
const formatExp = (exp: string) => (/^\d{4}$/.test(exp) ? `${exp.slice(0, 2)}/${exp.slice(2)}` : exp);

/** Apple Pay only starts on a page served over https. Anywhere else its button is left off. */
const usable = (wallet: Wallet) => wallet !== "apple-pay" || (typeof location !== "undefined" && location.protocol === "https:");

function PlaceholderField({ field, loading }: { field: (typeof PLACEHOLDERS)[number]; loading: boolean }) {
  return (
    <div className="field">
      <span className="field-label">{field.label}</span>
      <div className="card-field" data-loading={loading || undefined}>
        <span className="card-field-placeholder">{field.placeholder}</span>
        {field.id === "card-number" && <span className="card-field-mark"><CardBrand brand={null} /></span>}
      </div>
    </div>
  );
}

/**
 * What stands where the payment component will be: in the builder's preview for good, and on the real page
 * until the component has drawn its fields. The wallet buttons are sketches of where the real ones go.
 */
function Placeholders({ wallets, loading }: { wallets: Wallet[]; loading: boolean }) {
  return (
    <div className="card-fields" aria-hidden={loading || undefined}>
      {wallets.length > 0 && !loading && (
        <div className="wallet-sketches">
          <div className="wallet-sketch-row">
            {wallets.map((w) => <span className="wallet-sketch" key={w}>{WALLET_NAMES[w]}</span>)}
          </div>
          <span className="wallet-or">or pay with a card</span>
        </div>
      )}
      <PlaceholderField field={PLACEHOLDERS[0]} loading={loading} />
      <div className="card-fields-row">
        <PlaceholderField field={PLACEHOLDERS[1]} loading={loading} />
        <PlaceholderField field={PLACEHOLDERS[2]} loading={loading} />
      </div>
    </div>
  );
}

export function PaymentSection({ checkout, card, preview, locked, amount, wallet, onDropWallet, values, onChange, errors, touched }: Props) {
  const choiceName = useId();
  const saved = checkout.savedCard;
  const enteringCard = !(saved && values.useSavedCard);
  const failed = !preview && card.status === "failed";
  const loading = !preview && card.status === "loading";
  const Widget = card.Component;

  // Each of these is handed to the component as it is, and a new object would have it set its fields up again.
  const appearance = useMemo(() => paymentAppearance(checkout.branding), [checkout.branding]);
  const walletKey = checkout.wallets.join(",");
  const methods = useMemo(() => ["card" as const, ...checkout.wallets.filter(usable)], [walletKey]);
  const express = useMemo(() => ({ amount, currency: "USD", countryCode: "US" }), [amount]);

  return (
    <div className="field-stack">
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

      {wallet && enteringCard && (
        <div className="wallet-ready" role="status">
          <span className="wallet-ready-text">
            <span className="wallet-ready-title">
              {wallet.card ? `${cardBrandName(wallet.card.brand)} ending in ${wallet.card.last4}` : "Your wallet payment is approved"}
            </span>
            <span className="wallet-ready-detail">Approved in your wallet. Press Pay to finish.</span>
          </span>
          <button type="button" className="text-button" onClick={onDropWallet}>Use a card instead</button>
        </div>
      )}

      {preview ? (
        <div hidden={!enteringCard}><Placeholders wallets={checkout.wallets} loading={false} /></div>
      ) : (
        <>
          {enteringCard && loading && <Placeholders wallets={[]} loading />}
          {/* Stays mounted once the component has drawn into it: hidden, never removed, so what was typed is kept. */}
          <div
            className="payment-widget" hidden={!enteringCard || failed || wallet !== null}
            inert={locked} data-locked={locked || undefined} data-loading={loading || undefined}
          >
            {Widget && checkout.tokenizationKey && (
              <Widget
                key={card.mount} ref={card.widget} tokenizationKey={checkout.tokenizationKey}
                layout="multiLine" paymentMethods={methods} showDivider={methods.length > 1}
                expressCheckoutConfig={express} appearance={appearance} {...card.callbacks}
              />
            )}
          </div>
        </>
      )}

      {!(wallet && enteringCard) && (
        <Field label="Name on card" name="name" error={shownError(errors, touched, "name")}>
          <input
            className="control" type="text" autoComplete="cc-name" spellCheck={false} autoCapitalize="words" autoCorrect="off" maxLength={100} required
            value={values.name} onChange={(e) => onChange({ name: e.target.value })}
          />
        </Field>
      )}

      {checkout.offerSave && enteringCard && !wallet && (
        <Checkbox
          label="Save this card for next time" name="saveCard"
          checked={values.saveCard} onChange={(checked) => onChange({ saveCard: checked })}
        />
      )}
    </div>
  );
}
