import { test, expect } from "bun:test";
import {
  NO_SURCHARGE, announcement, canPay, confirmDetail, gaveUp, initialSurcharge, quoteFromServer, quoteSource, reconcile, settleRequote,
  shownSurcharge, surchargeFromCard, surchargeHint, surchargeLabel, surchargeReducer, cardNote, includesSurcharge,
  type CardSurcharge, type Quote, type SurchargeEvent, type SurchargeState,
} from "../src/web/checkout/surchargeState";

const credit = (max_amount: number | null, max_percent: number | null = 2.49, applied_cap = "merchant_cap"): { surcharge: CardSurcharge } =>
  ({ surcharge: { allowed: true, max_percent, max_amount, applied_cap } });
const debit = { surcharge: { allowed: false, max_percent: null, max_amount: null, applied_cap: "non_credit_card" } };
const none: Quote = { amount: 0, percent: null, note: "none" };
const q62: Quote = { amount: 62, percent: 2.49, note: "none" };

const run = (events: SurchargeEvent[], from: SurchargeState = initialSurcharge) => events.reduce(surchargeReducer, from);

// ---------- surchargeFromCard ----------

test("an allowed quote is the amount in cents with its rate", () => {
  expect(surchargeFromCard(credit(0.62))).toEqual(q62);
});

test("amounts convert to exact cents and round down, never up", () => {
  for (const [dollars, cents] of [[0.57, 57], [0.29, 29], [1.15, 115], [9.96, 996], [0.625, 62], [0.629, 62], [0.07, 7]] as const) {
    expect(surchargeFromCard(credit(dollars)).amount).toBe(cents);
  }
});

test("an absent card or an absent block is no surcharge", () => {
  for (const card of [null, undefined, {}, { surcharge: undefined }]) expect(surchargeFromCard(card)).toEqual(none);
});

test("a debit or prepaid card is no surcharge, and says why", () => {
  expect(surchargeFromCard(debit)).toEqual({ amount: 0, percent: null, note: "not_credit" });
});

test("any other refusal is no surcharge with nothing to say", () => {
  for (const cap of ["state_prohibition", "card_brand_prohibition", "merchant_prohibition", "no_policy_matches", "something_new", undefined]) {
    expect(surchargeFromCard({ surcharge: { allowed: false, max_percent: null, max_amount: null, applied_cap: cap } })).toEqual(none);
  }
});

test("an allowed quote without an amount, or under a cap this page does not know, is no surcharge", () => {
  expect(surchargeFromCard(credit(null))).toEqual(none);
  expect(surchargeFromCard(credit(0.62, 2.49, "a_cap_added_later"))).toEqual(none);
  expect(surchargeFromCard({ surcharge: { allowed: true, max_percent: 2.49, max_amount: 0.62 } })).toEqual(none);
  // Allowed, yet named as a debit card: the amount is still zero and the note is not claimed.
  expect(surchargeFromCard(credit(0.62, 2.49, "non_credit_card"))).toEqual(none);
});

test("amounts that are not a positive number are no surcharge", () => {
  for (const bad of [0, -1, 0.004, Number.NaN, Number.POSITIVE_INFINITY, "0.62" as unknown as number]) {
    expect(surchargeFromCard(credit(bad))).toEqual(none);
  }
});

test("a quote without a usable rate keeps its amount", () => {
  expect(surchargeFromCard(credit(0.62, null))).toEqual({ amount: 62, percent: null, note: "none" });
  expect(surchargeFromCard(credit(0.62, "2.49" as unknown as number))).toEqual({ amount: 62, percent: null, note: "none" });
});

test("a block that is not an object is no surcharge", () => {
  expect(surchargeFromCard({ surcharge: "yes" as unknown as CardSurcharge })).toEqual(none);
  expect(surchargeFromCard({ surcharge: { allowed: "true" } as unknown as CardSurcharge })).toEqual(none);
});

// ---------- the state the page shows and pays ----------

test("nothing is shown before a card is quoted, and the form can be paid", () => {
  expect(shownSurcharge(initialSurcharge)).toEqual(NO_SURCHARGE);
  expect(canPay(initialSurcharge)).toBe(true);
});

test("a credit card adds the surcharge, a debit card takes it away, and a credit card brings it back", () => {
  let s = run([{ type: "quoted", from: "block", card: "45463411", quote: q62 }]);
  expect(shownSurcharge(s)).toEqual(q62);
  s = run([{ type: "quoted", from: "block", card: "45397850", quote: surchargeFromCard(debit) }], s);
  expect(shownSurcharge(s)).toEqual({ amount: 0, percent: null, note: "not_credit" });
  s = run([{ type: "quoted", from: "block", card: "45463411", quote: q62 }], s);
  expect(shownSurcharge(s)).toEqual(q62);
});

test("while a new quote is awaited the old figure is neither shown nor payable", () => {
  let s = run([{ type: "quoted", from: "block", card: "45463411", quote: q62 }, { type: "stale" }]);
  expect(shownSurcharge(s)).toEqual(NO_SURCHARGE);
  expect(canPay(s)).toBe(false);
  // The amount went from $25.00 to $50.00, and the new quote arrives.
  s = run([{ type: "quoted", from: "block", card: "45463411", quote: { amount: 124, percent: 2.49, note: "none" } }], s);
  expect(shownSurcharge(s).amount).toBe(124);
  expect(canPay(s)).toBe(true);
});

test("a quote that never arrives ends as no surcharge, and the form can be paid", () => {
  const s = run([{ type: "quoted", from: "block", card: "45463411", quote: q62 }, { type: "stale" }, { type: "reset" }]);
  expect(shownSurcharge(s)).toEqual(NO_SURCHARGE);
  expect(canPay(s)).toBe(true);
});

test("the figure from tokenization is the one sent, when it is the one on screen", () => {
  const s = run([{ type: "quoted", from: "block", card: "45463411", quote: q62 }]);
  expect(reconcile(s, credit(0.62))).toEqual({ action: "send", surcharge: 62 });
  expect(reconcile(initialSurcharge, debit)).toEqual({ action: "send", surcharge: 0 });
  expect(reconcile(initialSurcharge, null)).toEqual({ action: "send", surcharge: 0 });
});

test("a figure from tokenization that differs from the screen is shown first, never sent", () => {
  const shown = run([{ type: "quoted", from: "block", card: "45463411", quote: q62 }]);
  const higher = reconcile(shown, credit(0.75, 3));
  expect(higher.action).toBe("confirm");
  if (higher.action !== "confirm") throw new Error("unreachable");
  expect(shownSurcharge(higher.state)).toEqual({ amount: 75, percent: 3, note: "none" });
  // The customer confirms: the same figure comes back from the next tokenization and is sent.
  expect(reconcile(higher.state, credit(0.75, 3))).toEqual({ action: "send", surcharge: 75 });

  // Nothing on screen, a surcharge at tokenization: shown, not sent.
  expect(reconcile(initialSurcharge, credit(0.62)).action).toBe("confirm");
  // A surcharge on screen, none at tokenization: the lower total is shown too.
  const gone = reconcile(shown, debit);
  expect(gone.action).toBe("confirm");
  if (gone.action === "confirm") expect(shownSurcharge(gone.state).amount).toBe(0);
});

test("the server's figure is shown, and it is the one the next payment sends", () => {
  let s = run([{ type: "quoted", from: "block", card: "45463411", quote: q62 }, { type: "server", surcharge: 50, percent: 2 }]);
  expect(shownSurcharge(s)).toEqual({ amount: 50, percent: 2, note: "none" });
  expect(canPay(s)).toBe(true);
  // Collect.js still says 62 for this card. The server's word stands.
  expect(reconcile(s, credit(0.62))).toEqual({ action: "send", surcharge: 50 });
  // The same card looked up again changes nothing.
  s = run([{ type: "quoted", from: "block", card: "45463411", quote: q62 }], s);
  expect(shownSurcharge(s).amount).toBe(50);

  const zero = run([{ type: "quoted", from: "block", card: "45463411", quote: q62 }, { type: "server", surcharge: 0, percent: null }]);
  expect(shownSurcharge(zero)).toEqual(NO_SURCHARGE);
  expect(reconcile(zero, credit(0.62))).toEqual({ action: "send", surcharge: 0 });
});

test("the server's figure is dropped when the card or what it was quoted on changes", () => {
  const s = run([{ type: "quoted", from: "block", card: "45463411", quote: q62 }, { type: "server", surcharge: 50, percent: 2 }]);
  const otherCard = run([{ type: "quoted", from: "block", card: "55555555", quote: { amount: 70, percent: 2.8, note: "none" } }], s);
  expect(shownSurcharge(otherCard).amount).toBe(70);
  expect(otherCard.changes).toBe(0);
  const newAmount = run([{ type: "stale" }, { type: "quoted", from: "block", card: "45463411", quote: q62 }], s);
  expect(shownSurcharge(newAmount)).toEqual(q62);
  expect(run([{ type: "reset" }], s)).toEqual(initialSurcharge);
});

test("two answers in a row that the surcharge changed is where the page stops asking", () => {
  let s = run([{ type: "server", surcharge: 62, percent: 2.49 }]);
  expect(gaveUp(s)).toBe(false);
  s = run([{ type: "server", surcharge: 0, percent: null }], s);
  expect(gaveUp(s)).toBe(true);
  expect(shownSurcharge(s)).toEqual(NO_SURCHARGE);
  // Any other answer from the server starts the count again.
  expect(gaveUp(run([{ type: "answered" }, { type: "server", surcharge: 62, percent: 2.49 }], s))).toBe(false);
});

test("a server figure without a rate still shows its amount", () => {
  expect(quoteFromServer(62, null)).toEqual({ amount: 62, percent: null, note: "none" });
  expect(quoteFromServer(0, 2.49)).toEqual(NO_SURCHARGE);
});

// ---------- words ----------

test("the row names the quoted rate to two places", () => {
  expect(surchargeLabel(2.49)).toBe("Credit card surcharge (2.49%)");
  expect(surchargeLabel(3)).toBe("Credit card surcharge (3.00%)");
  expect(surchargeLabel(2.7)).toBe("Credit card surcharge (2.70%)");
  expect(surchargeLabel(null)).toBe("Credit card surcharge");
});

test("a change is announced in one sentence, and no change is not announced", () => {
  expect(announcement(none, q62, 2500)).toBe("Credit card surcharge of $0.62 added. New total $25.62.");
  expect(announcement(q62, none, 2500)).toBe("Credit card surcharge removed. Total $25.00.");
  expect(announcement(q62, { amount: 124, percent: 2.49, note: "none" }, 5000)).toBe("Credit card surcharge is now $1.24. New total $51.24.");
  expect(announcement(none, { amount: 0, percent: null, note: "not_credit" }, 2500)).toBe("No surcharge on this card. Total $25.00.");
  expect(announcement(q62, { amount: 0, percent: null, note: "not_credit" }, 2500)).toBe("Credit card surcharge removed. Total $25.00.");
  expect(announcement(q62, q62, 2500)).toBeNull();
  expect(announcement(none, none, 2500)).toBeNull();
});

test("the confirm notice says what changed in plain words", () => {
  expect(confirmDetail({ surcharge: 62, percent: 2.49, total: 2562 }))
    .toBe("A credit card surcharge of $0.62 (2.49%) applies to this card. Your new total is $25.62.");
  expect(confirmDetail({ surcharge: 62, percent: null, total: 2562 }))
    .toBe("A credit card surcharge of $0.62 applies to this card. Your new total is $25.62.");
  expect(confirmDetail({ surcharge: 0, percent: null, total: 2500 }))
    .toBe("No surcharge applies to this card. Your total is $25.00.");
});

test("with no surcharge on screen the summary says what a card could carry, and the card's own note says only what concerns the card", () => {
  expect(surchargeHint("3.00")).toBe("A surcharge of up to 3.00% applies to credit cards. Debit cards are not surcharged.");
  expect(cardNote(none, false)).toEqual({ state: "idle", text: "" });
  expect(cardNote({ amount: 0, percent: null, note: "not_credit" }, false)).toEqual({ state: "none", text: "No surcharge on this card" });
  // A surcharge is shown in the summary and nowhere else.
  expect(cardNote(q62, false)).toEqual({ state: "idle", text: "" });
  expect(includesSurcharge(q62)).toBe("Includes a 2.49% credit card surcharge of $0.62.");
  expect(includesSurcharge({ amount: 62, percent: null, note: "none" })).toBe("Includes a credit card surcharge of $0.62.");
  expect(cardNote(q62, true)).toEqual({ state: "checking", text: "Checking card fee" });
});

// ---- where the figure for a typed card comes from ----

test("a lookup with a surcharge block is used as it is", () => {
  expect(quoteSource({ bin: "454634", type: "visa", category: "credit", ...credit(0.62) }))
    .toEqual({ from: "block", card: "454634", quote: q62 });
  expect(quoteSource({ bin: "453978", category: "debit", ...debit }))
    .toEqual({ from: "block", card: "453978", quote: { amount: 0, percent: null, note: "not_credit" } });
});

test("a lookup with a BIN and no block is quoted by the server", () => {
  expect(quoteSource({ bin: "454634", type: "visa", category: "credit" })).toEqual({ from: "server", bin: "454634" });
  expect(quoteSource({ bin: "45463411", category: "unknown" })).toEqual({ from: "server", bin: "45463411" });
  expect(quoteSource({ bin: "555555" })).toEqual({ from: "server", bin: "555555" });
});

test("a debit or prepaid card with no block needs no quote", () => {
  const notCredit = { amount: 0, percent: null, note: "not_credit" } as const;
  expect(quoteSource({ bin: "453978", category: "debit" })).toEqual({ from: "category", card: "453978", quote: notCredit });
  expect(quoteSource({ bin: "453978", category: "prepaid" })).toEqual({ from: "category", card: "453978", quote: notCredit });
  // Only those two exact words. Anything else is asked.
  for (const category of ["Debit", "deferred_debit", "charge", "unknown", ""]) {
    expect(quoteSource({ bin: "453978", category }).from).toBe("server");
  }
});

test("no card, or one without a usable BIN and without a block, is nothing to quote", () => {
  for (const lookup of [null, {}, { type: "visa" }, { bin: "4546" }, { bin: "454634111" }, { bin: "45463a" }]) {
    expect(quoteSource(lookup)).toEqual({ from: "nothing" });
  }
});

// ---- at payment, with no surcharge block from tokenization ----

const serverQuoted = (card: string, quote: Quote = q62) => run([{ type: "quoted", from: "bin", card, quote }]);

test("the tokenized card is the card the quote was for: the figure on screen is sent", () => {
  expect(reconcile(serverQuoted("454634"), { bin: "454634" })).toEqual({ action: "send", surcharge: 62 });
  // Six digits against eight of the same number is the same card.
  expect(reconcile(serverQuoted("454634"), { bin: "45463411" })).toEqual({ action: "send", surcharge: 62 });
  expect(reconcile(serverQuoted("45463411"), { bin: "454634" })).toEqual({ action: "send", surcharge: 62 });
  expect(reconcile(serverQuoted("453978", { amount: 0, percent: null, note: "not_credit" }), { bin: "453978" })).toEqual({ action: "send", surcharge: 0 });
});

test("the tokenized card is not the card the quote was for: its own quote is fetched before anything is sent", () => {
  // The lookup still described the debit card typed first. The credit card was the one tokenized.
  expect(reconcile(serverQuoted("453978", { amount: 0, percent: null, note: "not_credit" }), { bin: "454634" })).toEqual({ action: "requote", bin: "454634" });
  expect(reconcile(serverQuoted("454634"), { bin: "453978" })).toEqual({ action: "requote", bin: "453978" });
  // No lookup ever arrived.
  expect(reconcile(initialSurcharge, { bin: "454634" })).toEqual({ action: "requote", bin: "454634" });
  // Tokenization gave no usable BIN: there is nothing to compare or ask, so the figure on screen stands.
  expect(reconcile(serverQuoted("454634"), { bin: "" })).toEqual({ action: "send", surcharge: 62 });
  expect(reconcile(serverQuoted("454634"), {})).toEqual({ action: "send", surcharge: 62 });
});

test("a block at tokenization is still the first choice, and a block that was there and is gone is no surcharge", () => {
  expect(reconcile(serverQuoted("454634"), { bin: "454634", ...credit(0.62) })).toEqual({ action: "send", surcharge: 62 });
  expect(reconcile(serverQuoted("454634"), { bin: "454634", ...credit(0.75, 3) }).action).toBe("confirm");
  const fromBlock = run([{ type: "quoted", from: "block", card: "454634", quote: q62 }]);
  const gone = reconcile(fromBlock, { bin: "454634" });
  expect(gone.action).toBe("confirm");
  if (gone.action === "confirm") expect(shownSurcharge(gone.state)).toEqual(NO_SURCHARGE);
});

test("the server's figure from a changed surcharge is sent whatever card tokenization names", () => {
  const s = run([{ type: "server", surcharge: 50, percent: 2 }], serverQuoted("454634"));
  expect(reconcile(s, { bin: "453978" })).toEqual({ action: "send", surcharge: 50 });
});

test("the fetched quote for the tokenized card is sent when it is the figure on screen, and shown first when it is not", () => {
  const shownDebit = serverQuoted("453978", { amount: 0, percent: null, note: "not_credit" });
  const changed = settleRequote(shownDebit, "454634", q62);
  expect(changed.action).toBe("confirm");
  expect(shownSurcharge(changed.state)).toEqual(q62);
  expect(changed.state.card).toBe("454634");
  // Confirmed: the next tokenization names the same card, and the figure goes.
  expect(reconcile(changed.state, { bin: "454634" })).toEqual({ action: "send", surcharge: 62 });

  const same = settleRequote(serverQuoted("454634"), "45463499", q62);
  expect(same).toMatchObject({ action: "send", surcharge: 62 });
  expect(same.state.card).toBe("45463499");

  const dropped = settleRequote(serverQuoted("454634"), "453978", { amount: 0, percent: null, note: "not_credit" });
  expect(dropped.action).toBe("confirm");
  expect(shownSurcharge(dropped.state).amount).toBe(0);
});
