import { formatMoney } from "../../shared/amount";

/** The block Collect.js returns on `card.surcharge`, in both the lookup and the tokenization callback. */
export type CardSurcharge = { allowed: boolean; max_percent: number | null; max_amount: number | null; applied_cap?: string };

/**
  A surcharge as the page shows it: `amount` in cents, `percent` as 2.49 for 2.49%. `not_credit` says the
  card is debit or prepaid, the one reason for no surcharge that the customer is told.
*/
export type Quote = { amount: number; percent: number | null; note: "none" | "not_credit" };

export const NO_SURCHARGE: Quote = { amount: 0, percent: null, note: "none" };

/** The rules that permit a surcharge. Any other `applied_cap`, including one added later, means no surcharge. */
const PERMITTING_CAPS = new Set(["legal_cap", "card_brand_cap", "merchant_cap", "cost_of_acceptance"]);

/** Dollars to cents, rounded down. The small nudge undoes binary float error (1.15 * 100 is 114.99999999999999). */
function toCentsFloor(dollars: unknown): number {
  if (typeof dollars !== "number" || !Number.isFinite(dollars) || dollars <= 0) return 0;
  return Math.floor(dollars * 100 + 1e-6);
}

/** What a card object from Collect.js says the surcharge is. Anything absent, refused or unrecognized is none. */
export function surchargeFromCard(card: { surcharge?: CardSurcharge } | null | undefined): Quote {
  const s: unknown = card?.surcharge;
  if (typeof s !== "object" || s === null) return NO_SURCHARGE;
  const { allowed, max_amount, max_percent, applied_cap } = s as Partial<CardSurcharge>;
  if (allowed === false) return applied_cap === "non_credit_card" ? { amount: 0, percent: null, note: "not_credit" } : NO_SURCHARGE;
  if (allowed !== true || !PERMITTING_CAPS.has(applied_cap ?? "")) return NO_SURCHARGE;
  const amount = toCentsFloor(max_amount);
  if (amount < 1) return NO_SURCHARGE;
  return { amount, percent: typeof max_percent === "number" && Number.isFinite(max_percent) ? max_percent : null, note: "none" };
}

/** The figure a server answer carries (a changed surcharge, or a saved card's quote). */
export function quoteFromServer(surcharge: number, percent: number | null, note: Quote["note"] = "none"): Quote {
  return surcharge > 0 ? { amount: surcharge, percent, note: "none" } : note === "not_credit" ? { ...NO_SURCHARGE, note } : NO_SURCHARGE;
}

export type SurchargeState = {
  /** The card the quote is for (its BIN, or "saved"). A different card starts afresh. */
  card: string;
  /** The latest figure for this card, amount and address. */
  quote: Quote;
  /** A newer figure has been asked for: the one in hand is out of date, so it is not shown and cannot be paid. */
  pending: boolean;
  /** What the server answered when the page's figure differed from its own. It stands until the card or its inputs change. */
  server: Quote | null;
  /** How many times in a row the server has answered that the surcharge changed. */
  changes: number;
};

export const initialSurcharge: SurchargeState = { card: "", quote: NO_SURCHARGE, pending: false, server: null, changes: 0 };

export type SurchargeEvent =
  /** A figure arrived: a Collect.js lookup for the card being typed, or the server's quote for the saved card. */
  | { type: "quoted"; card: string; quote: Quote }
  /** The amount or the address changed, or the saved card was chosen: a new figure is on its way. */
  | { type: "stale" }
  /** There is nothing to quote, or the quote never came: no surcharge. */
  | { type: "reset" }
  /** The server would charge a different surcharge from the one the page sent. */
  | { type: "server"; surcharge: number; percent: number | null }
  /** The server answered a payment with anything else. */
  | { type: "answered" };

export function surchargeReducer(state: SurchargeState, event: SurchargeEvent): SurchargeState {
  switch (event.type) {
    case "quoted": {
      const sameCard = event.card === state.card;
      return {
        card: event.card, quote: event.quote, pending: false,
        server: sameCard ? state.server : null, changes: sameCard ? state.changes : 0,
      };
    }
    case "stale":
      return { ...state, pending: true, server: null, changes: 0 };
    case "reset":
      return initialSurcharge;
    case "server":
      return { ...state, pending: false, server: quoteFromServer(event.surcharge, event.percent), changes: state.changes + 1 };
    case "answered":
      return state.changes === 0 ? state : { ...state, changes: 0 };
  }
}

/** The surcharge on screen, and so the only one that may be sent. */
export function shownSurcharge(state: SurchargeState): Quote {
  if (state.pending) return NO_SURCHARGE;
  return state.server ?? state.quote;
}

/** False while a figure is awaited: the total on screen is not final. */
export const canPay = (state: SurchargeState): boolean => !state.pending;

/** After this many "the surcharge changed" answers in a row, the page stops explaining and says it could not confirm the fee. */
const CHANGES_BEFORE_GIVING_UP = 2;
export const gaveUp = (state: SurchargeState): boolean => state.changes >= CHANGES_BEFORE_GIVING_UP;

/**
  What to do with the figure tokenization returned, which is the freshest one for a typed card. It is sent only
  when it is the figure on screen. Otherwise the screen is brought up to date and the customer confirms first.
  A figure the server has already given for this card is sent as it is.
*/
export function reconcile(
  state: SurchargeState, card: { surcharge?: CardSurcharge } | null | undefined,
): { action: "send"; surcharge: number } | { action: "confirm"; state: SurchargeState } {
  if (state.server && !state.pending) return { action: "send", surcharge: state.server.amount };
  const fresh = surchargeFromCard(card);
  if (fresh.amount === shownSurcharge(state).amount) return { action: "send", surcharge: fresh.amount };
  return { action: "confirm", state: { ...state, quote: fresh, pending: false, server: null } };
}

const formatPercent = (percent: number) => percent.toFixed(2);

/** "Credit card surcharge (2.49%)": the row's name on the checkout page and on the receipt. */
export function surchargeLabel(percent: number | null): string {
  return percent === null ? "Credit card surcharge" : `Credit card surcharge (${formatPercent(percent)}%)`;
}

/**
  What a checkout that can surcharge says while there is no surcharge on screen: what a credit card could be
  charged, or that the card in hand is not charged one. Empty while a figure is being looked up.
*/
export function surchargeHint(shown: Quote, checking: boolean, displayPercent: string): string {
  if (checking || shown.amount > 0) return "";
  if (shown.note === "not_credit") return "No surcharge on this card";
  return `A surcharge of up to ${displayPercent}% applies to credit cards. Debit cards are not surcharged.`;
}

/** One sentence for a screen reader when the surcharge on screen changes. Null when there is nothing new to say. */
export function announcement(before: Quote, after: Quote, base: number): string | null {
  if (before.amount === after.amount) {
    return after.amount === 0 && after.note === "not_credit" && before.note !== "not_credit"
      ? `No surcharge on this card. Total ${formatMoney(base)}.` : null;
  }
  if (after.amount === 0) return `Credit card surcharge removed. Total ${formatMoney(base)}.`;
  const total = formatMoney(base + after.amount);
  return before.amount === 0
    ? `Credit card surcharge of ${formatMoney(after.amount)} added. New total ${total}.`
    : `Credit card surcharge is now ${formatMoney(after.amount)}. New total ${total}.`;
}

/** The second line of the notice that asks the customer to confirm a changed total. */
export function confirmDetail(change: { surcharge: number; percent: number | null; total: number }): string {
  if (change.surcharge === 0) return `No surcharge applies to this card. Your total is ${formatMoney(change.total)}.`;
  const rate = change.percent === null ? "" : ` (${formatPercent(change.percent)}%)`;
  return `A credit card surcharge of ${formatMoney(change.surcharge)}${rate} applies to this card. Your new total is ${formatMoney(change.total)}.`;
}
