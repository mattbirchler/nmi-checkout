import { useEffect, type CSSProperties } from "react";
import type { PublicCheckout } from "../../shared/public";
import { computeTotals, formatMoney, type Totals } from "../../shared/amount";
import { googleFontUrl, themeVars } from "./theme";
import { Summary } from "./Summary";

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

export function CheckoutPage({ checkout, preview = false }: Props) {
  const { branding, content, charge } = checkout;

  useGoogleFont(branding.font);
  useEffect(() => {
    if (!preview) document.title = content.headline || "Checkout";
  }, [preview, content.headline]);

  // A custom checkout has no total until Task 9 supplies the amount the customer enters.
  const totals: Totals | null = charge.type === "custom" ? null : computeTotals(charge);

  const payVerb = charge.type === "subscription" ? "Subscribe" : "Pay";
  const payLabel = totals ? `${payVerb} ${formatMoney(totals.total)}` : payVerb;

  return (
    <div
      className="checkout"
      data-layout={branding.layout}
      data-theme={branding.theme}
      data-preview={preview || undefined}
      style={themeVars(branding) as CSSProperties}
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
            <Summary checkout={checkout} totals={totals} />
          </div>
        </aside>

        <main className="checkout-form">
          <div className="checkout-form-inner">
            {checkout.tokenizationKey === null ? (
              <p className="checkout-closed">This checkout isn't able to take payments right now.</p>
            ) : (
              <form className="checkout-fields" onSubmit={(e) => e.preventDefault()} noValidate>
                {/* Empty sections collapse. Tasks 9 and 10 fill them in this order. */}
                <section className="checkout-section" data-slot="contact">{/* Task 9: email, phone, company */}</section>
                <section className="checkout-section" data-slot="address">{/* Task 9: billing and shipping address */}</section>
                <section className="checkout-section" data-slot="custom-fields">{/* Task 9: merchant-defined fields */}</section>
                <section className="checkout-section" data-slot="payment">{/* Task 10: card fields or saved card */}</section>

                {content.blocks.length > 0 && (
                  <section className="checkout-section checkout-blocks" data-slot="blocks">
                    {content.blocks.map((b) => <p key={b.id}>{b.text}</p>)}
                  </section>
                )}

                <section className="checkout-section" data-slot="consents">{/* Task 9: consent checkboxes */}</section>

                <div className="checkout-section" data-slot="pay">
                  {/* Placeholder until Task 10 replaces it with the real pay button. */}
                  <button type="submit" className="pay-button" disabled>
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
