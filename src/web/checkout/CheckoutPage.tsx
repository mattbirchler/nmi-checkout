import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type FocusEvent, type FormEvent, type ReactNode } from "react";
import type { PublicCheckout } from "../../shared/public";
import { computeTotals, formatMoney, parseAmountInput, type Totals } from "../../shared/amount";
import { googleFontUrl, themeVars } from "./theme";
import { fieldErrors, initialValues, type FormValues } from "./formState";
import { Summary } from "./Summary";
import { AmountInput } from "./AmountInput";
import { ContactFields, hasContactFields } from "./ContactFields";
import { AddressFields } from "./AddressFields";
import { CustomFields } from "./CustomFields";
import { Consents } from "./Consents";
import { Checkbox } from "./Field";

type Props = {
  checkout: PublicCheckout;
  /** Rendered inside the builder's preview pane: fills its container and leaves the document title alone. */
  preview?: boolean;
};

function useGoogleFont(font: string) {
  useEffect(() => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = googleFontUrl(font);
    document.head.appendChild(link);
    return () => link.remove();
  }, [font]);
}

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
  const [values, setValues] = useState(() => initialValues(checkout));
  const [touched, setTouched] = useState<ReadonlySet<string>>(() => new Set());
  const change = useCallback((patch: Partial<FormValues>) => setValues((v) => ({ ...v, ...patch })), []);

  const errors = fieldErrors(values, checkout);
  const totals = totalsFor(charge, values.amountText);
  const form = { values, onChange: change, errors, touched };

  // Every control carries its field path in data-field, so one handler on the root marks fields as touched.
  const touchOnBlur = (e: FocusEvent<HTMLElement>) => {
    const field = e.target.dataset.field;
    if (field) setTouched((t) => (t.has(field) ? t : new Set(t).add(field)));
  };

  // Placeholder for Task 10's submit: show every error and move to the first field that needs attention.
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const controls = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-field]") ?? []);
    setTouched((t) => new Set([...t, ...controls.map((c) => c.dataset.field!)]));
    controls.find((c) => errors[c.dataset.field!])?.focus();
  };

  const payVerb = charge.type === "subscription" ? "Subscribe" : "Pay";
  const payLabel = totals ? `${payVerb} ${formatMoney(totals.total)}` : payVerb;

  const billing = fields.billingAddress !== "off";
  const shipping = fields.shippingAddress !== "off";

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
              customAmountSlot={charge.type === "custom" && checkout.tokenizationKey !== null
                ? <AmountInput charge={charge} {...form} />
                : undefined}
            />
          </div>
        </aside>

        <main className="checkout-form">
          <div className="checkout-form-inner">
            {checkout.tokenizationKey === null ? (
              <p className="checkout-closed">This checkout isn't able to take payments right now.</p>
            ) : (
              <form className="checkout-fields" onSubmit={submit} noValidate>
                {hasContactFields(fields) && (
                  <Section slot="contact" title="Contact">
                    <ContactFields fields={fields} {...form} />
                  </Section>
                )}

                {billing && (
                  <Section slot="billing-address" title="Billing address" optional={fields.billingAddress === "optional"}>
                    <AddressFields kind="billing" required={fields.billingAddress === "required"} {...form} />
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

                <section className="checkout-section" data-slot="payment">{/* Task 10: name on card, card fields or saved card */}</section>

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

                <div className="checkout-section" data-slot="pay">
                  {/* Placeholder until Task 10 replaces it with the real pay button. */}
                  <button type="submit" className="pay-button">
                    <span className="pay-button-verb">{payVerb}</span>
                    <span className="pay-button-full">{payLabel}</span>
                  </button>
                </div>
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
