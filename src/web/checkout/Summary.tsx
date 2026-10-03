import { useRef, type ReactNode } from "react";
import type { PublicCheckout } from "../../shared/public";
import { formatMoney, type Totals } from "../../shared/amount";
import { NO_SURCHARGE, surchargeHint as hintFor, surchargeLabel, type Quote } from "./surchargeState";

type Charge = PublicCheckout["charge"];
type Subscription = Extract<Charge, { type: "subscription" }>;

type Props = {
  checkout: PublicCheckout;
  /** Null until there is an amount to show (a custom checkout before a valid amount is entered). */
  totals: Totals | null;
  /** The total to pay as it is drawn right now, surcharge included: it counts to a new value when it changes. */
  shownTotal: number | null;
  /**
   * The surcharge on screen, where one can apply. Its row then has a place above the total whether or not
   * there is an amount to show, so nothing moves when it arrives. Leave it out where surcharging does not apply.
   */
  surcharge?: Quote;
  /** What to say in the surcharge row's place while there is no surcharge: see `surchargeHint`. */
  surchargeHint?: string;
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

/** The note that stands in the surcharge line's place, and the longest thing it can say. */
type Hint = { text: string; longest: string };

/**
 * The surcharge on its own line. It shares its place with a short note for when there is no surcharge, so the
 * place is always taken and nothing below it moves. On the way out the line keeps its last figures.
 */
function SurchargeRow({ quote, hint }: { quote: Quote; hint?: Hint }) {
  const last = useRef(quote);
  const shown = quote.amount > 0;
  if (shown) last.current = quote;
  const { amount, percent } = last.current;
  return (
    <div className="summary-surcharge" data-slot="surcharge" data-shown={shown || undefined}>
      <dt aria-hidden={shown ? undefined : true}>{surchargeLabel(percent)}</dt>
      <dd className="amount" aria-hidden={shown ? undefined : true}>{amount > 0 ? formatMoney(amount) : ""}</dd>
      {hint && (
        <dd className="summary-surcharge-hint" aria-hidden={shown ? true : undefined}>
          {/* Never seen: it keeps the row as tall as its longest sentence, whichever one is showing. */}
          <span className="summary-surcharge-sizer" aria-hidden="true">{hint.longest}</span>
          {/* Keyed, so a new sentence fades in. */}
          <span key={hint.text}>{hint.text}</span>
        </dd>
      )}
    </div>
  );
}

/** Above this many lines the list scrolls, so the total stays in view. */
const LONG_ORDER = 6;

/** Lines and totals. Rendered inline on wide layouts and inside the Details toggle on narrow ones. */
function Breakdown({ charge, totals, total, surcharge, hint }: { charge: Charge; totals: Totals; total: number; surcharge?: Quote; hint?: Hint }) {
  if (charge.type !== "items") {
    const line = totals.lines[0]!;
    // Where a surcharge can apply, a single charge is set out like an order: its line, the surcharge, the total.
    if (surcharge) {
      return (
        <div className="summary-breakdown">
          <dl className="summary-lines">
            <Row label={line.label} amount={line.amount} />
          </dl>
          <dl className="summary-totals">
            <SurchargeRow quote={surcharge} hint={hint} />
            <Row kind="total" label="Total" amount={total} />
          </dl>
        </div>
      );
    }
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
        {surcharge && <SurchargeRow quote={surcharge} hint={hint} />}
        <Row kind="total" label="Total" amount={total} />
      </dl>
    </div>
  );
}

export function Summary({ checkout, totals, shownTotal, surcharge, surchargeHint, customAmountSlot }: Props) {
  const hint: Hint | undefined = checkout.surcharge && surchargeHint !== undefined
    ? { text: surchargeHint, longest: hintFor(NO_SURCHARGE, false, checkout.surcharge.displayPercent) }
    : undefined;
  const { charge } = checkout;
  const per = charge.type === "subscription" ? PER[charge.interval] : null;
  const description = charge.type === "items" ? "" : charge.description;

  return (
    <div className="summary" data-charge={charge.type} data-surcharging={surcharge ? "" : undefined}>
      {/* Compact layout on wide screens: one line only. The amount lives in the pay button. */}
      <p className="summary-oneline">{oneLine(charge)}</p>

      {/* Wide screens: the amount in large type. Items show their total at the end of the lines instead. */}
      {/* Where a surcharge can apply, a fixed charge is set out as a line and a total below instead. */}
      {charge.type !== "items" && !(surcharge && charge.type === "fixed") && (description || (totals && charge.type !== "custom")) && (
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
          {surcharge && <SurchargeRow quote={shownTotal === null ? { ...surcharge, amount: 0 } : surcharge} hint={hint} />}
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
              <span className="amount">{formatMoney(shownTotal ?? totals.total)}</span>
              {per && <span className="summary-per">{per}</span>}
            </span>
            <span className="summary-bar-toggle">
              Details
              <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
                <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
          </summary>
          <Breakdown charge={charge} totals={totals} total={shownTotal ?? totals.total} surcharge={surcharge} hint={hint} />
        </details>
      )}

      {totals && (charge.type === "items" || (surcharge && charge.type === "fixed")) && (
        <div className="summary-inline">
          <Breakdown charge={charge} totals={totals} total={shownTotal ?? totals.total} surcharge={surcharge} hint={hint} />
        </div>
      )}
    </div>
  );
}
