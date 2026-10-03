import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type FocusEvent, type FormEvent, type ReactNode } from "react";
import type { PublicCheckout } from "../../shared/public";
import { computeTotals, formatMoney, parseAmountInput, type Totals } from "../../shared/amount";
import { themeVars } from "./theme";
import { useGoogleFont } from "./useGoogleFont";
import { fieldErrors, initialValues, toPayBody, type FormValues } from "./formState";
import { submitPayment } from "./api";
import { payOutcome, type PayOutcome } from "./payOutcome";
import { attemptStore, sessionAttemptStorage } from "./attemptStore";
import { useCardFields } from "./useCardFields";
import { useCountedAmount } from "./countUp";
import { PaymentSection } from "./PaymentSection";
import { PayButton } from "./PayButton";
import { Summary } from "./Summary";
import { AmountInput } from "./AmountInput";
import { ContactFields, hasContactFields } from "./ContactFields";
import { AddressFields } from "./AddressFields";
import { CustomFields } from "./CustomFields";
import { Consents } from "./Consents";
import { Checkbox } from "./Field";

/** "blocked" is an unknown outcome: paying again could charge twice, so the form stays locked. */
type Phase = "ready" | "processing" | "success" | "blocked";

const PER = { week: "per week", month: "per month", year: "per year" } as const;

type Props = {
  checkout: PublicCheckout;
  /** Rendered inside the builder's preview pane: fills its container and leaves the document title alone. */
  preview?: boolean;
};

/** The total to charge, or null while a custom amount is missing or out of range. */
function totalsFor(charge: PublicCheckout["charge"], amountText: string): Totals | null {
  try {
    return computeTotals(charge, charge.type === "custom" ? parseAmountInput(amountText) ?? undefined : undefined);
  } catch {
    return null;
  }
}

/** A titled group of fields. */
function Section({ slot, title, optional, children }: { slot: string; title: string; optional?: boolean; children: ReactNode }) {
  const titleId = useId();
  return (
    <section className="checkout-section" data-slot={slot} role="group" aria-labelledby={titleId}>
      <h2 className="section-title" id={titleId}>
        {title}
        {optional && <span className="field-optional">Optional</span>}
      </h2>
      {children}
    </section>
  );
}

export function CheckoutPage({ checkout, preview = false }: Props) {
  const { branding, content, charge, fields } = checkout;

  useGoogleFont(branding.font);
  useEffect(() => {
    if (!preview) document.title = content.headline || "Checkout";
  }, [preview, content.headline]);

  const root = useRef<HTMLDivElement>(null);
  const bannerRef = useRef<HTMLDivElement>(null);
  const formId = useId();
  const [values, setValues] = useState(() => initialValues(checkout));
  const [touched, setTouched] = useState<ReadonlySet<string>>(() => new Set());
  const [phase, setPhase] = useState<Phase>("ready");
  const [banner, setBanner] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  // Survives a reload, so paying again after one replays the same attempt on the server.
  const [attempts] = useState(() => attemptStore(checkout.id, preview ? null : sessionAttemptStorage()));
  // Set and read synchronously, so a second submit is refused before React has rendered the new phase.
  const submitting = useRef(false);
  // Set when the first field with an error should take focus once the form is usable again.
  const focusInvalid = useRef(false);

  const card = useCardFields({
    tokenizationKey: checkout.tokenizationKey ?? "",
    branding,
    enabled: !preview && checkout.tokenizationKey !== null,
  });

  const change = useCallback((patch: Partial<FormValues>) => {
    setValues((v) => ({ ...v, ...patch }));
    // A server error stands until the customer edits that field (or, for an address, that address).
    const changed = Object.keys(patch).map((k) => (k === "amountText" ? "customAmount" : k));
    setServerErrors((prev) => {
      const kept = Object.entries(prev).filter(([field]) => !changed.some((k) => field === k || field.startsWith(`${k}.`)));
      return kept.length === Object.keys(prev).length ? prev : Object.fromEntries(kept);
    });
  }, []);

  const errors = { ...fieldErrors(values, checkout), ...serverErrors };
  const totals = totalsFor(charge, values.amountText);
  // Counts to a new total when a custom amount changes. Null while there is no valid amount.
  const counted = useCountedAmount(totals?.total ?? null);
  const shownTotal = totals ? counted ?? totals.total : null;
  const form = { values, onChange: change, errors, touched };
  const locked = phase !== "ready";

  // Every control carries its field path in data-field, so one handler on the root marks fields as touched.
  const touchOnBlur = (e: FocusEvent<HTMLElement>) => {
    const field = e.target.dataset.field;
    if (field) setTouched((t) => (t.has(field) ? t : new Set(t).add(field)));
  };

  const controls = () => Array.from(root.current?.querySelectorAll<HTMLElement>("[data-field]") ?? []);
  const touchAll = () => setTouched((t) => new Set([...t, ...controls().map((c) => c.dataset.field!)]));

  // Runs after every render: disabled controls cannot take focus, so this waits for the form to unlock.
  useEffect(() => {
    if (!focusInvalid.current || phase !== "ready") return;
    focusInvalid.current = false;
    controls().find((c) => errors[c.dataset.field!])?.focus();
  });

  useEffect(() => {
    if (banner) bannerRef.current?.focus();
  }, [banner]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (preview || submitting.current || phase !== "ready") return; // guards double clicks
    submitting.current = true;
    const unlock = () => { submitting.current = false; setPhase("ready"); };

    setBanner(null);
    if (Object.keys(fieldErrors(values, checkout)).length) {
      touchAll();
      focusInvalid.current = true;
      unlock();
      return;
    }

    setPhase("processing");
    let body: object;
    try {
      const useSaved = values.useSavedCard && checkout.savedCard !== null;
      const tokenized = useSaved ? null : await card.tokenize();
      body = toPayBody(values, checkout, { attemptId: attempts.get(), paymentToken: tokenized?.token, card: tokenized?.card });
    } catch (err) {
      // Nothing has been sent to the server yet, so the same attempt can go again.
      setBanner(err instanceof Error ? err.message : "Something went wrong. Please try again.");
      unlock();
      return;
    }

    const outcome: PayOutcome = payOutcome(await submitPayment(checkout.id, body));
    switch (outcome.kind) {
      case "paid": {
        attempts.clear();
        setPhase("success");
        const { receiptUrl } = outcome;
        setTimeout(() => { location.assign(receiptUrl); }, 700);
        return;
      }
      case "blocked":
        // The charge may have gone through. The attempt id is kept, here and across a reload, and the form stays locked.
        setBanner(outcome.banner);
        setPhase("blocked");
        return;
      case "wait":
        setBanner(outcome.banner);
        break;
      case "retry": {
        // A used token cannot be reused and a finished attempt cannot be retried, so start a new attempt.
        attempts.renew();
        let message = outcome.banner;
        if (outcome.fieldErrors) {
          setServerErrors(Object.fromEntries(outcome.fieldErrors.map((x) => [x.field, x.message])));
          touchAll();
          focusInvalid.current = true;
          // An error with no field on screen (the card itself, say) would otherwise go unseen.
          const onScreen = new Set(controls().map((c) => c.dataset.field));
          const unseen = outcome.fieldErrors.find((x) => !onScreen.has(x.field));
          if (unseen) message ??= unseen.field === "payment" ? "Check your card details and try again." : unseen.message;
        }
        if (message) setBanner(message);
        break;
      }
    }
    unlock();
  }

  const payLabel = shownTotal === null ? "Pay"
    : charge.type === "subscription" ? `Subscribe for ${formatMoney(shownTotal)} ${PER[charge.interval]}`
    : `Pay ${formatMoney(shownTotal)}`;

  const billing = fields.billingAddress !== "off";
  const shipping = fields.shippingAddress !== "off";
  // A required shipping address copied from billing makes the billing fields required too.
  const billingRequired = fields.billingAddress === "required"
    || (billing && fields.shippingAddress === "required" && values.shippingSameAsBilling);

  return (
    <div
      ref={root}
      className="checkout"
      data-layout={branding.layout}
      data-theme={branding.theme}
      data-preview={preview || undefined}
      style={themeVars(branding) as CSSProperties}
      onBlur={touchOnBlur}
    >
      {checkout.mode === "test" && <div className="test-ribbon">Test mode</div>}

      <div className="checkout-frame">
        <aside className="checkout-summary">
          <div className="checkout-summary-inner">
            {(branding.logo || content.headline) && (
              <header className="checkout-identity">
                {branding.logo && <img className="checkout-logo" src={branding.logo} alt="" />}
                {content.headline && <h1 className="checkout-headline">{content.headline}</h1>}
              </header>
            )}
            {content.description && <p className="checkout-description">{content.description}</p>}
            <Summary
              checkout={checkout}
              totals={totals}
              shownTotal={shownTotal}
              customAmountSlot={charge.type === "custom" && checkout.tokenizationKey !== null
                ? <AmountInput charge={charge} formId={formId} disabled={locked} {...form} />
                : undefined}
            />
          </div>
        </aside>

        <main className="checkout-form">
          <div className="checkout-form-inner">
            {checkout.tokenizationKey === null ? (
              <p className="checkout-closed">This checkout isn't able to take payments right now.</p>
            ) : (
              <form id={formId} onSubmit={onSubmit} noValidate>
                {/* One switch locks every control while a payment is in flight or its outcome is unknown. */}
                <fieldset className="checkout-fields" disabled={locked}>
                  {hasContactFields(fields) && (
                    <Section slot="contact" title="Contact">
                      <ContactFields fields={fields} {...form} />
                    </Section>
                  )}

                  {billing && (
                    <Section slot="billing-address" title="Billing address" optional={!billingRequired}>
                      <AddressFields kind="billing" required={billingRequired} {...form} />
                    </Section>
                  )}

                  {shipping && (
                    <Section slot="shipping-address" title="Shipping address" optional={fields.shippingAddress === "optional"}>
                      {billing && (
                        <Checkbox
                          label="Same as billing address" name="shippingSameAsBilling"
                          checked={values.shippingSameAsBilling}
                          onChange={(checked) => change({ shippingSameAsBilling: checked })}
                        />
                      )}
                      {!(billing && values.shippingSameAsBilling) && (
                        <AddressFields kind="shipping" required={fields.shippingAddress === "required"} {...form} />
                      )}
                    </Section>
                  )}

                  {fields.custom.length > 0 && (
                    <Section slot="custom-fields" title="Additional information">
                      <CustomFields fields={fields.custom} {...form} />
                    </Section>
                  )}

                  <Section slot="payment" title="Payment">
                    <PaymentSection checkout={checkout} card={card} preview={preview} locked={locked} {...form} />
                  </Section>

                  {content.blocks.length > 0 && (
                    <section className="checkout-section checkout-blocks" data-slot="blocks">
                      {content.blocks.map((b) => <p key={b.id}>{b.text}</p>)}
                    </section>
                  )}

                  {content.consents.length > 0 && (
                    <section className="checkout-section" data-slot="consents">
                      <Consents consents={content.consents} {...form} />
                    </section>
                  )}

                  <div className="checkout-section checkout-pay" data-slot="pay" inert={preview}>
                    {banner && (
                      <div className="pay-banner" role="alert" tabIndex={-1} ref={bannerRef}>
                        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                          <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
                          <path d="M8 4.75v3.75M8 11v.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                        </svg>
                        <p>{banner}</p>
                      </div>
                    )}
                    <PayButton
                      state={phase === "blocked" ? "ready" : phase}
                      label={payLabel}
                      disabled={phase === "blocked"}
                    />
                  </div>
                </fieldset>
              </form>
            )}

            <footer className="checkout-footer">
              {content.links.length > 0 && (
                <nav className="checkout-links" aria-label="Policies">
                  {content.links.map((l) => (
                    <a key={l.url + l.label} href={l.url} target="_blank" rel="noopener noreferrer">{l.label}</a>
                  ))}
                </nav>
              )}
              <p className="checkout-powered">Powered by <strong>NMI</strong></p>
            </footer>
          </div>
        </main>
      </div>
    </div>
  );
}
