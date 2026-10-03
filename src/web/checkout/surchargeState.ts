import { formatMoney } from "../../shared/amount";

/** The block Collect.js returns on `card.surcharge`, in both the lookup and the tokenization callback. */
export type CardSurcharge = { allowed: boolean; max_percent: number | null; max_amount: number | null; applied_cap?: string };

/**
  A surcharge as the page shows it: `amount` in cents, `percent` as 2.49 for 2.49%. With no amount, `note` is why,
  where the customer is told: `not_credit` for a debit or prepaid card, `address` where surcharging is prohibited
  at the billing address, `refused` for any other refusal, and `none` when nothing is known.
*/
export type Quote = { amount: number; percent: number | null; note: "none" | "not_credit" | "address" | "refused" };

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

/** The figure a server answer carries (a changed surcharge, or a quote). `note` is kept only when there is no amount. */
export function quoteFromServer(surcharge: number, percent: number | null, note: Quote["note"] = "none"): Quote {
  return surcharge > 0 ? { amount: surcharge, percent, note: "none" } : note === "none" ? NO_SURCHARGE : { ...NO_SURCHARGE, note };
}

const ADDRESS_REASONS = new Set(["state_prohibition", "unsupported_jurisdiction"]);

/**
  What the reason on a server quote tells the customer. `unavailable` is not an answer about the card, and a rule
  that permits a surcharge is not a refusal, so neither claims anything.
*/
export function noteForReason(reason: unknown): Quote["note"] {
  if (typeof reason !== "string" || reason === "" || reason === "unavailable" || PERMITTING_CAPS.has(reason)) return "none";
  if (reason === "non_credit_card") return "not_credit";
  return ADDRESS_REASONS.has(reason) ? "address" : "refused";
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
  /** A newer figure has been asked for: the one in hand stays on screen, marked as being checked, and cannot be paid. */
  pending: boolean;
  /** What the server answered when the page's figure differed from its own. It stands until the card or its inputs change. */
  server: Quote | null;
  /** The card the server's figure was for (the tokenized BIN, or "saved"). Empty when the page could not name it. */
  serverCard: string;
  /** How many times in a row the server has answered that the surcharge changed. */
  changes: number;
};

export const initialSurcharge: SurchargeState = { card: "", fromBlock: false, quote: NO_SURCHARGE, pending: false, server: null, serverCard: "", changes: 0 };

export type SurchargeEvent =
  /**
    A figure arrived for `card` (a BIN, or "saved"): from a Collect.js `surcharge` block, or from what the BIN
    says (the server's quote for it, or a card category that carries no surcharge).
  */
  | { type: "quoted"; from: "block" | "bin"; card: string; quote: Quote }
  /**
    A new figure is on its way: the amount or the address changed, or `card` was entered or chosen. Left out,
    `card` is the card already in hand.
  */
  | { type: "stale"; card?: string }
  /** There is nothing to quote: no card, no amount, or no address yet. */
  | { type: "reset" }
  /** The card number field is empty. There is no card for any figure to be about, a figure the server named included. */
  | { type: "cleared" }
  /** The server would charge a different surcharge from the one the page sent, for the card that was sent. */
  | { type: "server"; surcharge: number; percent: number | null; card?: string }
  /** The server answered a payment with anything else. */
  | { type: "answered" };

export function surchargeReducer(state: SurchargeState, event: SurchargeEvent): SurchargeState {
  switch (event.type) {
    case "quoted": {
      const same = event.card === state.card;
      return {
        card: event.card, fromBlock: event.from === "block", quote: event.quote, pending: false,
        server: same ? state.server : null, serverCard: same ? state.serverCard : "", changes: same ? state.changes : 0,
      };
    }
    case "stale": {
      // The figure of the same card stays while its new one is fetched. Another card's figure says nothing about this one.
      const same = event.card === undefined || event.card === state.card;
      return {
        card: event.card ?? state.card, fromBlock: same && state.fromBlock, quote: same ? state.quote : NO_SURCHARGE,
        pending: true, server: null, serverCard: "", changes: 0,
      };
    }
    case "reset":
      // The customer was just shown the server's figure and asked to confirm it. Only a new card, amount or address ends it.
      return state.server ? state : initialSurcharge;
    case "cleared":
      return initialSurcharge;
    case "server":
      return {
        ...state, pending: false, server: quoteFromServer(event.surcharge, event.percent),
        serverCard: event.card ?? "", changes: state.changes + 1,
      };
    case "answered":
      return state.changes === 0 ? state : { ...state, changes: 0 };
  }
}

/** The surcharge on screen. While `pending` it is the last one known for this card, and it cannot be paid. */
export function shownSurcharge(state: SurchargeState): Quote {
  return state.server ?? state.quote;
}

/** False while a figure is awaited: the total on screen is not final. */
export const canPay = (state: SurchargeState): boolean => !state.pending;

/** After this many "the surcharge changed" answers in a row, the page stops explaining and says it could not confirm the surcharge. */
const CHANGES_BEFORE_GIVING_UP = 2;
export const gaveUp = (state: SurchargeState): boolean => state.changes >= CHANGES_BEFORE_GIVING_UP;

/** Six digits of a number and eight digits of the same number are the same card. */
const sameCard = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);

export type SubmitDecision =
  /** Pay with this surcharge, which is the one on screen. */
  | { action: "send"; surcharge: number; state: SurchargeState }
  /** The figure for the tokenized card is not the one on screen: show `state` and let the customer confirm. */
  | { action: "confirm"; state: SurchargeState }
  /** The tokenized card is not the card the figure on screen is for: fetch its quote and decide again with it. */
  | { action: "requote"; bin: string }
  /** The quote could not be fetched and a surcharge is on screen: nothing is sent and nothing changes. */
  | { action: "block" };

/**
  What to do at payment with the card that was actually tokenized. The figure sent must be the one for that card
  and the one on screen.
  - A figure the server gave for this payment is sent as it is, as long as the same card was tokenized again.
  - A `surcharge` block from tokenization is the freshest figure: sent when it is the one on screen, shown first
    when it is not. A block that was there while typing and is gone at tokenization is no surcharge.
  - Without a block, the card is known by its BIN. The same BIN the figure on screen was for: that figure is sent.
    Another BIN (the lookup described an earlier card, or never arrived): `requote`, and the caller comes back
    with `fetched`, the server's quote for that BIN, or null when it could not be had.
*/
export function submitDecision(
  state: SurchargeState, tokenized: { surcharge?: CardSurcharge; bin?: string } | null | undefined, fetched?: Quote | null,
): SubmitDecision {
  const shown = shownSurcharge(state).amount;
  const bin = usableBin(tokenized?.bin) ? tokenized.bin : null;
  if (state.server && !state.pending && (bin === null || state.serverCard === "" || sameCard(state.serverCard, bin)))
    return { action: "send", surcharge: shown, state };
  const hasBlock = typeof tokenized?.surcharge === "object" && tokenized.surcharge !== null;
  if (hasBlock || (state.fromBlock && !state.server)) {
    const fresh = surchargeFromCard(tokenized);
    const next: SurchargeState = { ...state, card: bin ?? state.card, fromBlock: hasBlock, quote: fresh, pending: false, server: null, serverCard: "" };
    return fresh.amount === shown ? { action: "send", surcharge: shown, state: state.server ? next : state } : { action: "confirm", state: next };
  }
  if (bin === null || (!state.server && state.card !== "" && sameCard(state.card, bin))) return { action: "send", surcharge: shown, state };
  if (fetched === undefined) return { action: "requote", bin };
  if (fetched === null) return shown === 0 ? { action: "send", surcharge: 0, state } : { action: "block" };
  // The fetched quote becomes the figure for the tokenized card, and any count of server changes starts again.
  const next: SurchargeState = { ...initialSurcharge, card: bin, quote: fetched };
  return fetched.amount === shown ? { action: "send", surcharge: shown, state: next } : { action: "confirm", state: next };
}

/**
  The last check before a payment goes: the surcharge about to be sent must be the one that was on screen when the
  customer clicked. The figure can change while the card is tokenized (Collect.js names the card late, and its
  quote lands), and a figure the customer has not seen is shown first, never sent.
*/
export function seenAtClick<D extends SubmitDecision>(decision: D, shownAtClick: number): D | Extract<SubmitDecision, { action: "confirm" }> {
  return decision.action === "send" && decision.surcharge !== shownAtClick ? { action: "confirm", state: decision.state } : decision;
}

/**
  A click on the pay button while the surcharge was still being checked is kept, and the form goes once the
  figure lands, provided the total is the one that was on screen when the customer clicked. A different one is
  shown first.
*/
export function queuedClick(shownAtClick: number, landed: Quote): "submit" | "confirm" {
  return landed.amount === shownAtClick ? "submit" : "confirm";
}

/** On the pay button while the surcharge for the card is fetched. */
export const CHECKING = "Checking for a card surcharge";
/** After two changed surcharges in a row, or when the quote for the tokenized card could not be had. */
export const SURCHARGE_UNCONFIRMED = "We couldn't confirm the credit card surcharge. Check the total and try again.";

/** Two places, cut and not rounded: the page never names a rate above the quoted one. The nudge undoes float error. */
const formatPercent = (percent: number) => (Math.floor(percent * 100 + 1e-7) / 100).toFixed(2);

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
  The widest that sentence can be for an amount of `base` cents, to size its place before there is a surcharge.
  A surcharge is a small share of the amount, so it never has more digits than the amount itself.
*/
export function widestIncludesSurcharge(base: number): string {
  return includesSurcharge({ amount: base, percent: 0, note: "none" });
}

const NO_SURCHARGE_WORDS = { not_credit: "No surcharge on this card.", refused: "No surcharge on this card.", address: "No surcharge applies at this address." } as const;

/**
  The one sentence about surcharging in the summary while there is no surcharge row: why this card carries none,
  when that is known, and otherwise the disclosure. With a surcharge the row itself is what shows.
*/
export function summaryNote(displayPercent: string, shown: Quote): string {
  return shown.amount > 0 || shown.note === "none" ? surchargeHint(displayPercent) : NO_SURCHARGE_WORDS[shown.note];
}

/** One sentence for a screen reader when the surcharge on screen changes. Null when there is nothing new to say. */
export function announcement(before: Quote, after: Quote, base: number): string | null {
  if (before.amount === after.amount) {
    if (after.amount !== 0 || after.note === "none" || before.note === after.note) return null;
    return `${NO_SURCHARGE_WORDS[after.note].replace(/\.$/, "")}. Total ${formatMoney(base)}.`;
  }
  if (after.amount === 0) return `Credit card surcharge removed. Total ${formatMoney(base)}.`;
  const total = formatMoney(base + after.amount);
  return before.amount === 0
    ? `Credit card surcharge of ${formatMoney(after.amount)} added. New total ${total}.`
    : `Credit card surcharge is now ${formatMoney(after.amount)}. New total ${total}.`;
}

/** The second line of the notice that asks the customer to confirm a changed total. */
export function confirmDetail(change: { surcharge: number; percent: number | null; total: number; unknown?: boolean }): string {
  // `unknown`: the page has no surcharge to show because none could be quoted, which is not the same as none applying.
  if (change.surcharge === 0) return `${change.unknown ? "" : "No surcharge applies to this card. "}Your total is ${formatMoney(change.total)}.`;
  const rate = change.percent === null ? "" : ` (${formatPercent(change.percent)}%)`;
  return `A credit card surcharge of ${formatMoney(change.surcharge)}${rate} applies to this card. Your new total is ${formatMoney(change.total)}.`;
}

/**
  That line for the surcharge on screen, so the notice and the pay button always state one total. `base` is the
  amount before the surcharge, in cents. No surcharge is "none applies" when that is an answer (the server named
  it at payment, or the card is known to carry none), and left unsaid when it only means none could be quoted.
*/
export function confirmNotice(shown: Quote, base: number, serverNamed: boolean): string {
  return confirmDetail({
    surcharge: shown.amount, percent: shown.percent, total: base + shown.amount,
    unknown: shown.note === "none" && !serverNamed,
  });
}
