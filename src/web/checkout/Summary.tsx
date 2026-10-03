import type { ReactNode } from "react";
import type { PublicCheckout } from "../../shared/public";
import { formatMoney, type Totals } from "../../shared/amount";

type Charge = PublicCheckout["charge"];
type Subscription = Extract<Charge, { type: "subscription" }>;

type Props = {
  checkout: PublicCheckout;
  /** Null until there is an amount to show (a custom checkout before a valid amount is entered). */
  totals: Totals | null;
  /** The total as it is drawn right now: it counts to a new value when a custom amount changes. */
  shownTotal: number | null;
  /** The amount input for custom checkouts. */
  customAmountSlot?: ReactNode;
};

const PER = { week: "per week", month: "per month", year: "per year" } as const;

function scheduleNote(charge: Subscription): string {
  const base = `Then ${formatMoney(charge.amount)} every ${charge.interval}`;
  return charge.payments > 0 ? `${base} for ${charge.payments} payments in total` : base;
}

/** The single line the compact layout shows in place of the full summary. */
function oneLine(charge: Charge): string {
  switch (charge.type) {
    case "items": {
      const count = charge.items.reduce((n, i) => n + i.quantity, 0);
      return count === 1 ? "1 item" : `${count} items`;
    }
    case "subscription":
      return `${formatMoney(charge.amount)} ${PER[charge.interval]}`;
    default:
      return charge.description || "Payment";
  }
}

function Row({ label, detail, amount, kind }: { label: string; detail?: string; amount: number; kind?: "line" | "sub" | "total" }) {
  return (
    <div className="summary-row" data-kind={kind ?? "line"}>
      <dt>
        <span className="summary-row-label">{label}</span>
        {detail && <span className="summary-row-detail">{detail}</span>}
      </dt>
      <dd className="amount">{formatMoney(amount)}</dd>
    </div>
  );
}

/** Above this many lines the list scrolls, so the total stays in view. */
const LONG_ORDER = 6;

/** Lines and totals. Rendered inline on wide layouts and inside the Details toggle on narrow ones. */
function Breakdown({ charge, totals }: { charge: Charge; totals: Totals }) {
  if (charge.type !== "items") {
    const line = totals.lines[0]!;
    return (
      <div className="summary-breakdown">
        <dl className="summary-totals">
          <Row label={line.label} amount={line.amount} />
        </dl>
        {charge.type === "subscription" && <p className="summary-note">{scheduleNote(charge)}</p>}
      </div>
    );
  }
  const long = totals.lines.length > LONG_ORDER;
  return (
    <div className="summary-breakdown">
      {/* A long list scrolls, so it takes keyboard focus for the arrow keys. */}
      <dl className="summary-lines" data-long={long || undefined} tabIndex={long ? 0 : undefined}
        role={long ? "group" : undefined} aria-label={long ? "Order items" : undefined}>
        {totals.lines.map((l, i) => <Row key={i} label={l.label} detail={l.detail} amount={l.amount} />)}
      </dl>
      <dl className="summary-totals">
        {totals.subtotal > 0 && <Row kind="sub" label="Subtotal" amount={totals.subtotal} />}
        {totals.tax > 0 && <Row kind="sub" label="Tax" amount={totals.tax} />}
        {totals.shipping > 0 && <Row kind="sub" label="Shipping" amount={totals.shipping} />}
        <Row kind="total" label="Total" amount={totals.total} />
      </dl>
    </div>
  );
}

export function Summary({ checkout, totals, shownTotal, customAmountSlot }: Props) {
  const { charge } = checkout;
  const per = charge.type === "subscription" ? PER[charge.interval] : null;
  const description = charge.type === "items" ? "" : charge.description;

  return (
    <div className="summary" data-charge={charge.type}>
      {/* Compact layout on wide screens: one line only. The amount lives in the pay button. */}
      <p className="summary-oneline">{oneLine(charge)}</p>

      {/* Wide screens: the amount in large type. Items show their total at the end of the lines instead. */}
      {charge.type !== "items" && (description || (totals && charge.type !== "custom")) && (
        <div className="summary-hero">
          {description && <p className="summary-hero-label">{description}</p>}
          {totals && charge.type !== "custom" && (
            <p className="summary-hero-amount">
              <span className="amount">{formatMoney(totals.total)}</span>
              {per && <span className="summary-per">{per}</span>}
            </p>
          )}
          {charge.type === "subscription" && <p className="summary-note">{scheduleNote(charge)}</p>}
        </div>
      )}

      {customAmountSlot && <div className="summary-custom">{customAmountSlot}</div>}

      {/* A custom checkout confirms what was typed with one total row. The row stays in place, empty, until the amount is valid. */}
      {charge.type === "custom" && customAmountSlot && (
        <dl className="summary-totals summary-custom-total">
          <div className="summary-row" data-kind="total" data-empty={shownTotal === null ? "" : undefined}>
            <dt><span className="summary-row-label">Total</span></dt>
            <dd className="amount">{shownTotal === null ? "" : formatMoney(shownTotal)}</dd>
          </div>
        </dl>
      )}

      {/* Narrow screens: a bar with the total. The lines sit behind a Details toggle. */}
      {totals && charge.type !== "custom" && (
        <details className="summary-bar">
          <summary>
            <span className="summary-bar-total">
              <span className="amount">{formatMoney(totals.total)}</span>
              {per && <span className="summary-per">{per}</span>}
            </span>
            <span className="summary-bar-toggle">
              Details
              <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
                <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
          </summary>
          <Breakdown charge={charge} totals={totals} />
        </details>
      )}

      {totals && charge.type === "items" && (
        <div className="summary-inline">
          <Breakdown charge={charge} totals={totals} />
        </div>
      )}
    </div>
  );
}
