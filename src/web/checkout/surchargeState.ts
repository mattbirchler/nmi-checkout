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

/**
  Where the figure for a card being typed comes from. A `surcharge` block from Collect.js is used as it is. Without
  one (some accounts never get one), a debit or prepaid card is known to carry none, and any other card with a
  usable BIN is quoted by the server. `card` is the BIN the figure is for.
*/
export type QuoteSource =
  | { from: "block" | "category"; card: string; quote: Quote }
  | { from: "server"; bin: string }
  | { from: "nothing" };

const usableBin = (bin: unknown): bin is string => typeof bin === "string" && /^\d{6,8}$/.test(bin);

export function quoteSource(lookup: { surcharge?: CardSurcharge; bin?: string; category?: string; type?: string } | null | undefined): QuoteSource {
  if (!lookup) return { from: "nothing" };
  if (typeof lookup.surcharge === "object" && lookup.surcharge !== null)
    return { from: "block", card: lookup.bin ?? "", quote: surchargeFromCard(lookup) };
  if (!usableBin(lookup.bin)) return { from: "nothing" };
  if (lookup.category === "debit" || lookup.category === "prepaid")
    return { from: "category", card: lookup.bin, quote: { amount: 0, percent: null, note: "not_credit" } };
  return { from: "server", bin: lookup.bin };
}

export type SurchargeState = {
  /** The card the quote is for (its BIN, or "saved"). A different card starts afresh. */
  card: string;
  /** True when the quote was read from a Collect.js `surcharge` block, which tokenization then repeats. */
  fromBlock: boolean;
  /** The latest figure for this card, amount and address. */
  quote: Quote;
  /** A newer figure has been asked for: the one in hand is out of date, so it is not shown and cannot be paid. */
  pending: boolean;
  /** What the server answered when the page's figure differed from its own. It stands until the card or its inputs change. */
  server: Quote | null;
  /** How many times in a row the server has answered that the surcharge changed. */
  changes: number;
};

export const initialSurcharge: SurchargeState = { card: "", fromBlock: false, quote: NO_SURCHARGE, pending: false, server: null, changes: 0 };

export type SurchargeEvent =
  /**
    A figure arrived for `card` (a BIN, or "saved"): from a Collect.js `surcharge` block, or from what the BIN
    says (the server's quote for it, or a card category that carries no surcharge).
  */
  | { type: "quoted"; from: "block" | "bin"; card: string; quote: Quote }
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
        card: event.card, fromBlock: event.from === "block", quote: event.quote, pending: false,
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

/** Six digits of a number and eight digits of the same number are the same card. */
const sameCard = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);

/**
  What to do at payment with the card that was actually tokenized. The figure sent must be the one for that card
  and the one on screen.
  - A figure the server has already given for this payment is sent as it is.
  - A `surcharge` block from tokenization is the freshest figure: sent when it is the one on screen, shown first
    when it is not. A block that was there while typing and is gone at tokenization is no surcharge.
  - Without a block, the card is known by its BIN. The same BIN the quote on screen was for: that figure is sent.
    Another BIN (the lookup described an earlier card, or never arrived): its quote must be fetched first.
*/
export function reconcile(
  state: SurchargeState, tokenized: { surcharge?: CardSurcharge; bin?: string } | null | undefined,
):
  | { action: "send"; surcharge: number }
  | { action: "confirm"; state: SurchargeState }
  | { action: "requote"; bin: string } {
  if (state.server && !state.pending) return { action: "send", surcharge: state.server.amount };
  const shown = shownSurcharge(state).amount;
  const hasBlock = typeof tokenized?.surcharge === "object" && tokenized.surcharge !== null;
  if (hasBlock || state.fromBlock) {
    const fresh = surchargeFromCard(tokenized);
    if (fresh.amount === shown) return { action: "send", surcharge: fresh.amount };
    return { action: "confirm", state: { ...state, fromBlock: hasBlock, quote: fresh, pending: false, server: null } };
  }
  const bin = tokenized?.bin;
  if (!usableBin(bin) || (state.card !== "" && sameCard(state.card, bin))) return { action: "send", surcharge: shown };
  return { action: "requote", bin };
}

/**
  The quote fetched for the tokenized card, after `reconcile` asked for it. It becomes the figure for that card.
  It is sent when it is what the screen already shows, and otherwise the customer sees it and confirms first.
*/
export function settleRequote(
  state: SurchargeState, bin: string, quote: Quote,
): { action: "send"; surcharge: number; state: SurchargeState } | { action: "confirm"; state: SurchargeState } {
  const next: SurchargeState = { card: bin, fromBlock: false, quote, pending: false, server: null, changes: 0 };
  return quote.amount === shownSurcharge(state).amount ? { action: "send", surcharge: quote.amount, state: next } : { action: "confirm", state: next };
}

const formatPercent = (percent: number) => percent.toFixed(2);

/** "Credit card surcharge (2.49%)": the row's name on the checkout page and on the receipt. */
export function surchargeLabel(percent: number | null): string {
  return percent === null ? "Credit card surcharge" : `Credit card surcharge (${formatPercent(percent)}%)`;
}

/** The disclosure a checkout that can surcharge shows, once, in its summary: what a credit card could be charged. */
export function surchargeHint(displayPercent: string): string {
  return `A surcharge of up to ${displayPercent}% applies to credit cards. Debit cards are not surcharged.`;
}

/** "Includes a 2.49% credit card surcharge of $0.62." */
export function includesSurcharge(shown: Quote): string {
  const rate = shown.percent === null ? "a" : `a ${formatPercent(shown.percent)}%`;
  return `Includes ${rate} credit card surcharge of ${formatMoney(shown.amount)}.`;
}

/**
  The note by the card fields. It says only what concerns the card in hand: that its surcharge is being looked up,
  or that there is none on this card. Otherwise it says nothing: the disclosure, and the surcharge once there is
  one, are in the summary, and each is said once.
*/
export function cardNote(shown: Quote, checking: boolean): { state: "idle" | "checking" | "none"; text: string } {
  if (checking) return { state: "checking", text: "Checking card fee" };
  if (shown.amount === 0 && shown.note === "not_credit") return { state: "none", text: "No surcharge on this card" };
  return { state: "idle", text: "" };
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
