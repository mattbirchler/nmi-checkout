import { useRef, type ReactNode } from "react";
import type { PublicCheckout } from "../../shared/public";
import { formatMoney, type Totals } from "../../shared/amount";
import { includesSurcharge, summaryNote, surchargeLabel, type Quote } from "./surchargeState";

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
  /** A newer surcharge is being fetched: the one shown, and the total with it, are marked as not final. */
  checking?: boolean;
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

/**
 * The surcharge on its own line. It shares its place with one sentence, which shows while there is no surcharge:
 * the disclosure of what a credit card could be charged, or why this card carries none. The place is always taken,
 * so nothing below it moves. On the way out the line keeps its last figures.
 */
function SurchargeRow({ quote, note, longest }: { quote: Quote; note?: string; longest?: string }) {
  const last = useRef(quote);
  const shown = quote.amount > 0;
  if (shown) last.current = quote;
  const { amount, percent } = last.current;
  return (
    <div className="summary-surcharge" data-slot="surcharge" data-shown={shown || undefined} data-noted={note ? "" : undefined}>
      {/* The term is always there for its two descriptions: the amount when there is one, the sentence when not. */}
      <dt>
        <span className="summary-surcharge-label" aria-hidden={shown ? undefined : true}>{surchargeLabel(percent)}</span>
        {!shown && <span className="visually-hidden">{surchargeLabel(null)}</span>}
      </dt>
      <dd className="amount" aria-hidden={shown ? undefined : true}>{amount > 0 ? formatMoney(amount) : ""}</dd>
      {note && (
        <dd className="summary-surcharge-hint" aria-hidden={shown ? true : undefined}>
          {/* The longest sentence, unseen, keeps the place one height whichever sentence shows. */}
          <span className="summary-surcharge-sizer" aria-hidden="true">{longest ?? note}</span>
          {/* Keyed, so a new sentence fades in as a new one. */}
          <span key={note}>{note}</span>
        </dd>
      )}
    </div>
  );
}

/** Above this many lines the list scrolls, so the total stays in view. */
const LONG_ORDER = 6;

/** Lines and totals. Rendered inline on wide layouts and inside the Details toggle on narrow ones. */
function Breakdown({ charge, totals, total, surcharge, note, longest }: { charge: Charge; totals: Totals; total: number; surcharge?: Quote; note?: string; longest?: string }) {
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
            <SurchargeRow quote={surcharge} note={note} longest={longest} />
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
        {surcharge && <SurchargeRow quote={surcharge} note={note} longest={longest} />}
        <Row kind="total" label="Total" amount={total} />
      </dl>
    </div>
  );
}

export function Summary({ checkout, totals, shownTotal, surcharge, checking, customAmountSlot }: Props) {
  // The one sentence the page says about surcharging while no surcharge is on screen.
  const note = checkout.surcharge && surcharge ? summaryNote(checkout.surcharge.displayPercent, surcharge) : undefined;
  // The longest thing the place under the total bar can say, which sets its height.
  const longest = checkout.surcharge ? summaryNote(checkout.surcharge.displayPercent, { amount: 0, percent: null, note: "none" }) : "";
  const { charge } = checkout;
  const per = charge.type === "subscription" ? PER[charge.interval] : null;
  const description = charge.type === "items" ? "" : charge.description;

  return (
    <div className="summary" data-charge={charge.type} data-surcharging={surcharge ? "" : undefined} data-checking={surcharge && checking ? "" : undefined}>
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
          {surcharge && <SurchargeRow quote={shownTotal === null ? { ...surcharge, amount: 0 } : surcharge} note={note} longest={longest} />}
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
          <Breakdown charge={charge} totals={totals} total={shownTotal ?? totals.total} surcharge={surcharge} note={note} longest={longest} />
        </details>
      )}

      {/* Narrow screens keep the lines behind Details, so the disclosure, and then the surcharge itself, sit under the bar. */}
      {totals && charge.type !== "custom" && surcharge && note && (
        <p className="summary-bar-note" data-shown={surcharge.amount > 0 || undefined}>
          <span className="summary-bar-note-sizer" aria-hidden="true">{longest}</span>
          <span key={surcharge.amount > 0 ? "applied" : note}>{surcharge.amount > 0 ? includesSurcharge(surcharge) : note}</span>
        </p>
      )}

      {totals && (charge.type === "items" || (surcharge && charge.type === "fixed")) && (
        <div className="summary-inline">
          <Breakdown charge={charge} totals={totals} total={shownTotal ?? totals.total} surcharge={surcharge} note={note} longest={longest} />
        </div>
      )}
    </div>
  );
}
