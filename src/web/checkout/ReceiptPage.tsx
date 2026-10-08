import { useEffect, useState, type CSSProperties } from "react";
import type { Receipt } from "../../shared/public";
import { formatMoney } from "../../shared/amount";
import { fetchReceipt } from "./api";
import { themeVars } from "./theme";
import { useGoogleFont } from "./useGoogleFont";
import { CardBrand, cardBrandName } from "./CardBrand";
import { Unavailable } from "./Unavailable";
import { formatCalendarDate, formatPaidAt, summaryRows } from "./receiptFormat";

type Props = {
  /** The checkout in the link. The receipt is looked up by payment and must belong to this checkout. */
  checkoutId: string;
  /** The `payment` query parameter, or null when the link has none. */
  paymentId: string | null;
};

/** Shown while the receipt loads. The branding is not known yet, so it uses the neutral page colors. */
function ReceiptSkeleton() {
  return (
    <div className="receipt" data-state="loading" aria-busy="true">
      <p className="visually-hidden" role="status">Loading receipt</p>
      <div className="receipt-stage">
        <div className="receipt-card receipt-skeleton">
          <span className="receipt-bone receipt-bone-mark" />
          <span className="receipt-bone" style={{ width: "38%" }} />
          <span className="receipt-bone receipt-bone-amount" />
          <span className="receipt-bone" style={{ width: "72%" }} />
          <div className="receipt-bone-rows">
            {[34, 46, 28, 40].map((width, i) => (
              <div key={i}>
                <span className="receipt-bone" style={{ width: "22%" }} />
                <span className="receipt-bone" style={{ width: `${width}%` }} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function ReceiptView({ receipt }: { receipt: Receipt }) {
  const { branding, lines, subscription } = receipt;
  const amount = formatMoney(receipt.amount);
  const paidOn = formatPaidAt(receipt.paidAt);
  const nextPayment = subscription?.nextBillingDate ? formatCalendarDate(subscription.nextBillingDate) : null;

  const totalRows = summaryRows(receipt);

  return (
    <div className="receipt" data-theme={branding.theme} style={themeVars(branding) as CSSProperties}>
      {receipt.mode === "test" && <div className="test-ribbon">Test mode</div>}

      <div className="receipt-stage">
        <main className="receipt-card">
          {(branding.logo || receipt.headline) && (
            <header className="receipt-identity">
              {branding.logo && <img className="receipt-logo" src={branding.logo} alt="" />}
              {receipt.headline && <p className="receipt-merchant">{receipt.headline}</p>}
            </header>
          )}

          <div className="receipt-hero">
            <span className="receipt-check" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="28" height="28">
                <path d="M5.5 12.5l4.25 4.25L18.5 8" pathLength="1" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
            <h1 className="receipt-title">Payment received</h1>
            <p className="receipt-amount">{amount}</p>
            {receipt.thankYou && <p className="receipt-thanks">{receipt.thankYou}</p>}
          </div>

          {lines.length > 0 && (
            <dl className="receipt-list" data-slot="lines">
              {lines.map((line, i) => (
                <div className="receipt-row" key={i}>
                  <dt>
                    {line.label}
                    {line.detail && <span className="receipt-row-detail">{line.detail}</span>}
                  </dt>
                  <dd className="receipt-figure">{formatMoney(line.amount)}</dd>
                </div>
              ))}
              {totalRows.map((row) => (
                <div className="receipt-row" data-kind={row.kind} key={row.label}>
                  <dt>{row.label}</dt>
                  <dd className="receipt-figure">{formatMoney(row.amount)}</dd>
                </div>
              ))}
            </dl>
          )}

          <dl className="receipt-list" data-slot="details">
            <div className="receipt-row">
              <dt>Paid with</dt>
              <dd className="receipt-card-used">
                <CardBrand brand={receipt.cardBrand} />
                <span>
                  {cardBrandName(receipt.cardBrand)}
                  {receipt.cardLast4 && <> ending in {receipt.cardLast4}</>}
                </span>
              </dd>
            </div>
            {paidOn && (
              <div className="receipt-row">
                <dt>Date</dt>
                <dd>{paidOn}</dd>
              </div>
            )}
            {receipt.transactionId && (
              <div className="receipt-row">
                <dt>Transaction ID</dt>
                <dd className="receipt-reference">{receipt.transactionId}</dd>
              </div>
            )}
            {receipt.orderId && (
              <div className="receipt-row">
                <dt>Order ID</dt>
                <dd className="receipt-reference">{receipt.orderId}</dd>
              </div>
            )}
            {receipt.poNumber && (
              <div className="receipt-row">
                <dt>PO number</dt>
                <dd className="receipt-reference">{receipt.poNumber}</dd>
              </div>
            )}
            {subscription && !subscription.setupFailed && nextPayment && (
              <div className="receipt-row">
                <dt>Next payment</dt>
                <dd>
                  {nextPayment}
                  <span className="receipt-row-detail receipt-figure">{amount} every {subscription.interval}</span>
                </dd>
              </div>
            )}
          </dl>

          {subscription?.setupFailed && (
            <div className="receipt-notice" role="note">
              <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
                <path d="M8 4.75v3.75M8 11v.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
              <p>Your payment went through, but we couldn't set up the recurring schedule. The merchant will be in touch.</p>
            </div>
          )}

          <footer className="receipt-footer">
            {receipt.manageUrl && <a className="receipt-print receipt-manage" href={receipt.manageUrl}>Manage your subscription</a>}
            <button type="button" className="receipt-print" onClick={() => window.print()}>
              <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                <path d="M4.5 6V2.5h7V6M4.5 11.5h-1A1.5 1.5 0 0 1 2 10V7.5A1.5 1.5 0 0 1 3.5 6h9A1.5 1.5 0 0 1 14 7.5V10a1.5 1.5 0 0 1-1.5 1.5h-1M4.5 9.5h7v4h-7z" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" />
              </svg>
              Print receipt
            </button>
            <p className="receipt-powered">Powered by <strong>NMI</strong></p>
          </footer>
        </main>
      </div>
    </div>
  );
}

export function ReceiptPage({ checkoutId, paymentId }: Props) {
  // undefined: loading. null: not found.
  const [receipt, setReceipt] = useState<Receipt | null | undefined>(paymentId ? undefined : null);

  useEffect(() => {
    if (!paymentId) { setReceipt(null); return; }
    let current = true;
    setReceipt(undefined);
    fetchReceipt(paymentId)
      .catch(() => null)
      .then((r) => { if (current) setReceipt(r); });
    return () => { current = false; };
  }, [paymentId]);

  const mine = receipt && receipt.checkoutId === checkoutId ? receipt : null;
  useGoogleFont(mine?.branding.font);
  useEffect(() => {
    if (mine) document.title = "Payment received";
  }, [mine]);

  if (receipt === undefined) return <ReceiptSkeleton />;
  // A payment opened under another checkout's link is not that checkout's receipt.
  if (receipt === null || receipt.checkoutId !== checkoutId) return <Unavailable />;
  return <ReceiptView receipt={receipt} />;
}
