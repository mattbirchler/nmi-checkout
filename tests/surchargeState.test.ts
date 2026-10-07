import { test, expect } from "bun:test";
import {
  CHECKING, NO_SURCHARGE, SURCHARGE_UNCONFIRMED, announcement, canPay, confirmDetail, gaveUp, initialSurcharge, noteForReason, queuedClick, seenAtClick, quoteFromServer, quoteSource, shownSurcharge, submitDecision, summaryNote, surchargeFromCard, surchargeHint, surchargeLabel, surchargeReducer, includesSurcharge, type CardSurcharge, type Quote, type SurchargeEvent, type SurchargeState, confirmNotice, widestIncludesSurcharge,
} from "../src/web/checkout/surchargeState";

const credit = (max_amount: number | null, max_percent: number | null = 2.49, applied_cap = "merchant_cap"): { surcharge: CardSurcharge } =>
  ({ surcharge: { allowed: true, max_percent, max_amount, applied_cap } });
const debit = { surcharge: { allowed: false, max_percent: null, max_amount: null, applied_cap: "non_credit_card" } };
const none: Quote = { amount: 0, percent: null, note: "none" };
const q62: Quote = { amount: 62, percent: 2.49, note: "none" };

/** The decision before any quote has been fetched, without the state it carries. */
const reconcile = (state: SurchargeState, tokenized: Parameters<typeof submitDecision>[1]) => {
  const d = submitDecision(state, tokenized);
  return d.action === "send" ? { action: d.action, surcharge: d.surcharge } : d;
};
/** The decision once the quote for the tokenized card has been fetched. */
const settleRequote = (state: SurchargeState, bin: string, quote: Quote | null) => {
  const d = submitDecision(state, { bin }, quote);
  if (d.action === "requote") throw new Error("asked to fetch twice");
  return d;
};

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

test("while a new quote for the same card is awaited the old figure stays on screen and cannot be paid", () => {
  let s = run([{ type: "quoted", from: "block", card: "45463411", quote: q62 }, { type: "stale" }]);
  expect(shownSurcharge(s)).toEqual(q62);
  expect(canPay(s)).toBe(false);
  // Naming the same card is the same thing.
  expect(shownSurcharge(run([{ type: "stale", card: "45463411" }], s))).toEqual(q62);
  // The amount went from $25.00 to $50.00, and the new quote arrives.
  s = run([{ type: "quoted", from: "block", card: "45463411", quote: { amount: 124, percent: 2.49, note: "none" } }], s);
  expect(shownSurcharge(s).amount).toBe(124);
  expect(canPay(s)).toBe(true);
});

test("a quote awaited for another card clears the figure of the card before", () => {
  const s = run([{ type: "quoted", from: "bin", card: "454634", quote: q62 }, { type: "stale", card: "555555" }]);
  expect(shownSurcharge(s)).toEqual(NO_SURCHARGE);
  expect(canPay(s)).toBe(false);
  expect(s.card).toBe("555555");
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
  // The payment component still says 62 for this card. The server's word stands.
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
});

test("the server's figure outlives a card that stops being reported, and goes when the amount or address changes", () => {
  const s = run([{ type: "quoted", from: "bin", card: "454634", quote: none }, { type: "server", surcharge: 62, percent: 2.49, card: "454634" }]);
  // The payment component reported nothing for a moment: the figure the customer was just asked to confirm stays.
  const after = run([{ type: "reset" }], s);
  expect(shownSurcharge(after)).toEqual(q62);
  expect(after.changes).toBe(1);
  expect(after.serverCard).toBe("454634");
  expect(shownSurcharge(run([{ type: "stale" }, { type: "reset" }], s))).toEqual(NO_SURCHARGE);
  // Without a server figure a reset still clears everything.
  expect(run([{ type: "quoted", from: "bin", card: "454634", quote: q62 }, { type: "reset" }])).toEqual(initialSurcharge);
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

test("a rate is cut to two places, never rounded up past what was quoted", () => {
  expect(surchargeLabel(2.495)).toBe("Credit card surcharge (2.49%)");
  expect(surchargeLabel(2.999)).toBe("Credit card surcharge (2.99%)");
  expect(surchargeLabel(2.4999999)).toBe("Credit card surcharge (2.49%)");
  // Binary floats: 1.15 and 2.3 are stored a hair under, and still read as themselves.
  expect(surchargeLabel(1.15)).toBe("Credit card surcharge (1.15%)");
  expect(surchargeLabel(2.3)).toBe("Credit card surcharge (2.30%)");
  expect(surchargeLabel(0.07)).toBe("Credit card surcharge (0.07%)");
  expect(includesSurcharge({ amount: 62, percent: 2.495, note: "none" })).toBe("Includes a 2.49% credit card surcharge of $0.62.");
  expect(confirmDetail({ surcharge: 62, percent: 2.495, total: 2562 })).toContain("(2.49%)");
});

test("a server's reason for no surcharge becomes what the customer is told", () => {
  expect(noteForReason("non_credit_card")).toBe("not_credit");
  expect(noteForReason("state_prohibition")).toBe("address");
  expect(noteForReason("unsupported_jurisdiction")).toBe("address");
  // Any other refusal is still a refusal for this card.
  for (const reason of ["card_brand_prohibition", "merchant_prohibition", "no_policy_matches", "something_new"]) expect(noteForReason(reason)).toBe("refused");
  // Not an answer about the card at all, or a rule that permits a surcharge: nothing is claimed.
  for (const reason of ["unavailable", "merchant_cap", "legal_cap", "card_brand_cap", "cost_of_acceptance", "", null, undefined, 7]) expect(noteForReason(reason)).toBe("none");
  expect(quoteFromServer(0, null, "address")).toEqual({ amount: 0, percent: null, note: "address" });
  expect(quoteFromServer(62, 2.49, "address")).toEqual(q62);
});

test("the summary says one thing about surcharging at a time", () => {
  const hint = "A surcharge of up to 3.00% applies to credit cards. Debit cards are not surcharged.";
  expect(summaryNote("3.00", none)).toBe(hint);
  expect(summaryNote("3.00", { amount: 0, percent: null, note: "not_credit" })).toBe("No surcharge on this card.");
  expect(summaryNote("3.00", { amount: 0, percent: null, note: "refused" })).toBe("No surcharge on this card.");
  expect(summaryNote("3.00", { amount: 0, percent: null, note: "address" })).toBe("No surcharge applies at this address.");
  // With a surcharge on screen its row says it. The words behind it are the disclosure, kept for its size.
  expect(summaryNote("3.00", q62)).toBe(hint);
});

test("no sentence the customer reads says fee", () => {
  expect(CHECKING).toBe("Checking for a card surcharge");
  expect(SURCHARGE_UNCONFIRMED).toBe("We couldn't confirm the credit card surcharge. Check the total and try again.");
  const said = [CHECKING, SURCHARGE_UNCONFIRMED, surchargeHint("3.00"), includesSurcharge(q62), surchargeLabel(2.49),
    confirmDetail({ surcharge: 62, percent: 2.49, total: 2562 }), confirmDetail({ surcharge: 0, percent: null, total: 2500 }),
    announcement(none, q62, 2500), announcement(q62, none, 2500), announcement(none, { amount: 0, percent: null, note: "address" }, 2500),
    ...(["none", "not_credit", "address", "refused"] as const).map((note) => summaryNote("3.00", { amount: 0, percent: null, note }))];
  for (const text of said) {
    expect(text).not.toMatch(/\bfee\b/i);
    expect(text).not.toContain("\u2014");
  }
});

test("a change is announced in one sentence, and no change is not announced", () => {
  expect(announcement(none, q62, 2500)).toBe("Credit card surcharge of $0.62 added. New total $25.62.");
  expect(announcement(q62, none, 2500)).toBe("Credit card surcharge removed. Total $25.00.");
  expect(announcement(q62, { amount: 124, percent: 2.49, note: "none" }, 5000)).toBe("Credit card surcharge is now $1.24. New total $51.24.");
  expect(announcement(none, { amount: 0, percent: null, note: "not_credit" }, 2500)).toBe("No surcharge on this card. Total $25.00.");
  expect(announcement(q62, { amount: 0, percent: null, note: "not_credit" }, 2500)).toBe("Credit card surcharge removed. Total $25.00.");
  expect(announcement(q62, q62, 2500)).toBeNull();
  expect(announcement(none, none, 2500)).toBeNull();
  expect(announcement(none, { amount: 0, percent: null, note: "address" }, 2500)).toBe("No surcharge applies at this address. Total $25.00.");
  expect(announcement(none, { amount: 0, percent: null, note: "refused" }, 2500)).toBe("No surcharge on this card. Total $25.00.");
  expect(announcement({ amount: 0, percent: null, note: "address" }, { amount: 0, percent: null, note: "address" }, 2500)).toBeNull();
});

test("the confirm notice says what changed in plain words", () => {
  expect(confirmDetail({ surcharge: 62, percent: 2.49, total: 2562 }))
    .toBe("A credit card surcharge of $0.62 (2.49%) applies to this card. Your new total is $25.62.");
  expect(confirmDetail({ surcharge: 62, percent: null, total: 2562 }))
    .toBe("A credit card surcharge of $0.62 applies to this card. Your new total is $25.62.");
  expect(confirmDetail({ surcharge: 0, percent: null, total: 2500 }))
    .toBe("No surcharge applies to this card. Your total is $25.00.");
  // The page could not get a quote for the card: it says the total and claims nothing about the card.
  expect(confirmDetail({ surcharge: 0, percent: null, total: 2500, unknown: true })).toBe("Your total is $25.00.");
  expect(confirmDetail({ surcharge: 62, percent: 2.49, total: 2562, unknown: true })).toContain("$0.62 (2.49%)");
});

test("the disclosure and the sentence for a surcharge under the total bar", () => {
  expect(surchargeHint("3.00")).toBe("A surcharge of up to 3.00% applies to credit cards. Debit cards are not surcharged.");
  expect(includesSurcharge(q62)).toBe("Includes a 2.49% credit card surcharge of $0.62.");
  expect(includesSurcharge({ amount: 62, percent: null, note: "none" })).toBe("Includes a credit card surcharge of $0.62.");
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

test("the server's figure is sent for the card it was given for, and another card is quoted afresh", () => {
  const s = run([{ type: "server", surcharge: 50, percent: 2, card: "454634" }], serverQuoted("454634"));
  expect(reconcile(s, { bin: "454634" })).toEqual({ action: "send", surcharge: 50 });
  expect(reconcile(s, { bin: "45463411" })).toEqual({ action: "send", surcharge: 50 });
  // Tokenization named no card, or the server figure came for a card the page could not name: it stands.
  expect(reconcile(s, {})).toEqual({ action: "send", surcharge: 50 });
  expect(reconcile(run([{ type: "server", surcharge: 50, percent: 2 }]), { bin: "453978" })).toEqual({ action: "send", surcharge: 50 });
  // Another card was tokenized after the change: its own quote, then a confirm, not the two-changes stop.
  expect(reconcile(s, { bin: "453978" })).toEqual({ action: "requote", bin: "453978" });
  const twice = run([{ type: "server", surcharge: 50, percent: 2, card: "454634" }], s);
  const next = submitDecision(twice, { bin: "453978" }, { amount: 0, percent: null, note: "not_credit" });
  expect(next.action).toBe("confirm");
  if (next.action !== "confirm") throw new Error("unreachable");
  expect(next.state).toMatchObject({ card: "453978", server: null, serverCard: "", changes: 0 });
  expect(gaveUp(next.state)).toBe(false);
});

test("a quote that could not be fetched at payment is never guessed", () => {
  // A surcharge is on screen for another card: nothing is sent, and nothing on screen changes.
  expect(submitDecision(serverQuoted("454634"), { bin: "555555" }, null)).toEqual({ action: "block" });
  // Nothing on screen: the payment goes with none, and the server has the last word.
  expect(submitDecision(initialSurcharge, { bin: "454634" }, null)).toMatchObject({ action: "send", surcharge: 0 });
  expect(submitDecision(serverQuoted("453978", { amount: 0, percent: null, note: "not_credit" }), { bin: "454634" }, null)).toMatchObject({ action: "send", surcharge: 0 });
});

test("a fetched quote is ignored when the tokenized card is the card on screen", () => {
  expect(submitDecision(serverQuoted("454634"), { bin: "454634" }, { amount: 99, percent: 3, note: "none" })).toMatchObject({ action: "send", surcharge: 62 });
});

test("a figure that changed while the card was tokenized is shown before it is sent", () => {
  const quoted = serverQuoted("454634");
  const send = submitDecision(quoted, { bin: "454634" });
  // The customer clicked on $25.62 and that is what goes.
  expect(seenAtClick(send, 62)).toEqual(send);
  // The customer clicked on $25.00: the quote landed during tokenization. It is on screen now, and waits for a second click.
  expect(seenAtClick(send, 0)).toEqual({ action: "confirm", state: quoted });
  const none = submitDecision(serverQuoted("453978", { amount: 0, percent: null, note: "not_credit" }), { bin: "453978" });
  expect(seenAtClick(none, 62)).toMatchObject({ action: "confirm" });
  expect(seenAtClick({ action: "block" }, 62)).toEqual({ action: "block" });
  const confirm = { action: "confirm", state: quoted } as const;
  expect(seenAtClick(confirm, 62)).toBe(confirm);
});

test("a click made while the surcharge was being checked pays only the total that was on screen", () => {
  expect(queuedClick(62, q62)).toBe("submit");
  expect(queuedClick(0, none)).toBe("submit");
  expect(queuedClick(0, { amount: 0, percent: null, note: "not_credit" })).toBe("submit");
  // The figure that landed is not the one the customer clicked on: it is shown first.
  expect(queuedClick(0, q62)).toBe("confirm");
  expect(queuedClick(62, none)).toBe("confirm");
});

test("the fetched quote for the tokenized card is sent when it is the figure on screen, and shown first when it is not", () => {
  const shownDebit = serverQuoted("453978", { amount: 0, percent: null, note: "not_credit" });
  const changed = settleRequote(shownDebit, "454634", q62);
  expect(changed.action).toBe("confirm");
  if (changed.action !== "confirm") throw new Error("unreachable");
  expect(shownSurcharge(changed.state)).toEqual(q62);
  expect(changed.state.card).toBe("454634");
  // Confirmed: the next tokenization names the same card, and the figure goes.
  expect(reconcile(changed.state, { bin: "454634" })).toEqual({ action: "send", surcharge: 62 });

  const same = settleRequote(serverQuoted("454634"), "555555", q62);
  expect(same).toMatchObject({ action: "send", surcharge: 62 });
  if (same.action !== "send") throw new Error("unreachable");
  expect(same.state.card).toBe("555555");

  const dropped = settleRequote(serverQuoted("454634"), "453978", { amount: 0, percent: null, note: "not_credit" });
  expect(dropped.action).toBe("confirm");
  if (dropped.action !== "confirm") throw new Error("unreachable");
  expect(shownSurcharge(dropped.state).amount).toBe(0);
});

test("an emptied card field clears everything, the server's figure included", () => {
  const confirmed = surchargeReducer(
    surchargeReducer(initialSurcharge, { type: "quoted", from: "bin", card: "45463411", quote: { amount: 62, percent: 2.49, note: "none" } }),
    { type: "server", surcharge: 75, percent: 3, card: "45463411" },
  );
  expect(shownSurcharge(confirmed).amount).toBe(75);
  // Nothing to quote yet keeps the figure the customer was just asked to confirm.
  expect(surchargeReducer(confirmed, { type: "reset" })).toBe(confirmed);
  // No card at all does not: there is nothing left for the figure to be about.
  expect(surchargeReducer(confirmed, { type: "cleared" })).toEqual(initialSurcharge);
  expect(shownSurcharge(surchargeReducer(confirmed, { type: "cleared" }))).toEqual(NO_SURCHARGE);
});

test("the confirm notice is worded from the surcharge on screen", () => {
  const credit = { amount: 62, percent: 2.49, note: "none" } as const;
  expect(confirmNotice(credit, 2500, false)).toBe("A credit card surcharge of $0.62 (2.49%) applies to this card. Your new total is $25.62.");
  expect(confirmNotice(credit, 2500, true)).toBe("A credit card surcharge of $0.62 (2.49%) applies to this card. Your new total is $25.62.");
  // No surcharge the server named is an answer. No surcharge because none could be quoted is not.
  expect(confirmNotice(NO_SURCHARGE, 2500, true)).toBe("No surcharge applies to this card. Your total is $25.00.");
  expect(confirmNotice(NO_SURCHARGE, 2500, false)).toBe("Your total is $25.00.");
  expect(confirmNotice({ amount: 0, percent: null, note: "not_credit" }, 2500, false)).toBe("No surcharge applies to this card. Your total is $25.00.");
});

test("the sentence above the pay button, and the widest it can be for an amount", () => {
  expect(includesSurcharge({ amount: 62, percent: 2.49, note: "none" })).toBe("Includes a 2.49% credit card surcharge of $0.62.");
  expect(includesSurcharge({ amount: 62, percent: null, note: "none" })).toBe("Includes a credit card surcharge of $0.62.");
  // The place is sized for a surcharge as long as the amount itself, which no surcharge reaches.
  expect(widestIncludesSurcharge(2500)).toBe("Includes a 0.00% credit card surcharge of $25.00.");
  expect(widestIncludesSurcharge(125000).length).toBeGreaterThanOrEqual(includesSurcharge({ amount: 5000, percent: 3.99, note: "none" }).length);
});
