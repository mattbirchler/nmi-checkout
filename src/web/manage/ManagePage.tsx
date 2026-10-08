import { useEffect, useState, type CSSProperties } from "react";
import type { PublicPortal } from "../../shared/portal";
import { themeVars } from "../checkout/theme";
import { useGoogleFont } from "../checkout/useGoogleFont";
import { CancelSection } from "./CancelSection";
import { CardSection } from "./CardSection";
import { formatDay, planTitle, priceLine } from "./format";
import { HistorySection } from "./HistorySection";
import { PlanSection } from "./PlanSection";

type Props = {
  portal: PublicPortal;
  token: string;
  /** In the builder: the page as a subscriber sees it, where nothing is sent. */
  preview?: boolean;
};

export function ManagePage({ portal: given, token, preview }: Props) {
  const [portal, setPortal] = useState(given);
  // The builder hands a new portal on every edit.
  useEffect(() => setPortal(given), [given]);
  const { branding, content } = portal;
  useGoogleFont(branding.font);
  useEffect(() => { if (!preview) document.title = content.headline || portal.name; }, [preview, content.headline, portal.name]);

  const active = portal.state === "active" ? portal : null;
  const next = active ? formatDay(active.subscription.nextChargeDate) : "";
  // What was saved when the subscriber cancelled here. Null for a subscription that ended some other way.
  const ended = portal.state === "ended" ? portal.ended : null;

  return (
    <div className="checkout manage" data-layout={branding.layout} data-theme={branding.theme} data-preview={preview || undefined} style={themeVars(branding) as CSSProperties}>
      {portal.mode === "test" && <div className="test-ribbon">Test mode</div>}
      <div className="checkout-frame">
        <aside className="checkout-summary">
          <div className="checkout-summary-inner">
            <header className="checkout-identity">
              {branding.logo && <img className="checkout-logo" src={branding.logo} alt="" />}
              {content.headline && <h1 className="checkout-headline">{content.headline}</h1>}
            </header>
            {content.description && <p className="checkout-description">{content.description}</p>}
            {active && (
              <div className="manage-summary">
                <p className="manage-summary-plan">{planTitle(active.subscription.plan)}</p>
                <p className="manage-summary-price">{priceLine(active.subscription.plan)}</p>
                {next && <p className="manage-summary-next">Next payment {next}</p>}
              </div>
            )}
            {content.returnUrl && (
              <p className="manage-return">
                <a href={content.returnUrl} onClick={preview ? (e) => e.preventDefault() : undefined}>← {content.returnLabel || "Back"}</a>
              </p>
            )}
          </div>
        </aside>
        <main className="checkout-form">
          <div className="checkout-form-inner">
            {active ? (
              <div className="manage-sections">
                <PlanSection portal={active} token={token} preview={preview} onChange={setPortal} />
                {(active.actions.changeCard || active.subscription.card.last4) && <CardSection portal={active} token={token} preview={preview} onChange={setPortal} />}
                {active.actions.history && <HistorySection history={active.history} />}
                {active.actions.cancel && <CancelSection portal={active} token={token} preview={preview} onChange={setPortal} />}
              </div>
            ) : ended ? (
              <section className="manage-ended" role="status">
                <h2 className="manage-ended-title">Your subscription is cancelled</h2>
                <p className="manage-detail">
                  You won't be charged again.{ended.paidThrough ? ` Your plan runs until ${formatDay(ended.paidThrough)}.` : ""}
                </p>
              </section>
            ) : (
              <section className="manage-ended" role="status">
                <h2 className="manage-ended-title">This subscription has ended.</h2>
                <p className="manage-detail">There is nothing left to manage here.</p>
              </section>
            )}
            <footer className="checkout-footer"><p className="checkout-powered">Powered by <strong>NMI</strong></p></footer>
          </div>
        </main>
      </div>
    </div>
  );
}
