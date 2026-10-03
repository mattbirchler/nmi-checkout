import { test, expect } from "bun:test";
import {
  NO_SURCHARGE, announcement, canPay, confirmDetail, gaveUp, initialSurcharge, quoteFromServer, reconcile,
  shownSurcharge, surchargeFromCard, surchargeHint, surchargeLabel, surchargeReducer,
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
  let s = run([{ type: "quoted", card: "45463411", quote: q62 }]);
  expect(shownSurcharge(s)).toEqual(q62);
  s = run([{ type: "quoted", card: "45397850", quote: surchargeFromCard(debit) }], s);
  expect(shownSurcharge(s)).toEqual({ amount: 0, percent: null, note: "not_credit" });
  s = run([{ type: "quoted", card: "45463411", quote: q62 }], s);
  expect(shownSurcharge(s)).toEqual(q62);
});

test("while a new quote is awaited the old figure is neither shown nor payable", () => {
  let s = run([{ type: "quoted", card: "45463411", quote: q62 }, { type: "stale" }]);
  expect(shownSurcharge(s)).toEqual(NO_SURCHARGE);
  expect(canPay(s)).toBe(false);
  // The amount went from $25.00 to $50.00, and the new quote arrives.
  s = run([{ type: "quoted", card: "45463411", quote: { amount: 124, percent: 2.49, note: "none" } }], s);
  expect(shownSurcharge(s).amount).toBe(124);
  expect(canPay(s)).toBe(true);
});

test("a quote that never arrives ends as no surcharge, and the form can be paid", () => {
  const s = run([{ type: "quoted", card: "45463411", quote: q62 }, { type: "stale" }, { type: "reset" }]);
  expect(shownSurcharge(s)).toEqual(NO_SURCHARGE);
  expect(canPay(s)).toBe(true);
});

test("the figure from tokenization is the one sent, when it is the one on screen", () => {
  const s = run([{ type: "quoted", card: "45463411", quote: q62 }]);
  expect(reconcile(s, credit(0.62))).toEqual({ action: "send", surcharge: 62 });
  expect(reconcile(initialSurcharge, debit)).toEqual({ action: "send", surcharge: 0 });
  expect(reconcile(initialSurcharge, null)).toEqual({ action: "send", surcharge: 0 });
});

test("a figure from tokenization that differs from the screen is shown first, never sent", () => {
  const shown = run([{ type: "quoted", card: "45463411", quote: q62 }]);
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
  let s = run([{ type: "quoted", card: "45463411", quote: q62 }, { type: "server", surcharge: 50, percent: 2 }]);
  expect(shownSurcharge(s)).toEqual({ amount: 50, percent: 2, note: "none" });
  expect(canPay(s)).toBe(true);
  // Collect.js still says 62 for this card. The server's word stands.
  expect(reconcile(s, credit(0.62))).toEqual({ action: "send", surcharge: 50 });
  // The same card looked up again changes nothing.
  s = run([{ type: "quoted", card: "45463411", quote: q62 }], s);
  expect(shownSurcharge(s).amount).toBe(50);

  const zero = run([{ type: "quoted", card: "45463411", quote: q62 }, { type: "server", surcharge: 0, percent: null }]);
  expect(shownSurcharge(zero)).toEqual(NO_SURCHARGE);
  expect(reconcile(zero, credit(0.62))).toEqual({ action: "send", surcharge: 0 });
});

test("the server's figure is dropped when the card or what it was quoted on changes", () => {
  const s = run([{ type: "quoted", card: "45463411", quote: q62 }, { type: "server", surcharge: 50, percent: 2 }]);
  const otherCard = run([{ type: "quoted", card: "55555555", quote: { amount: 70, percent: 2.8, note: "none" } }], s);
  expect(shownSurcharge(otherCard).amount).toBe(70);
  expect(otherCard.changes).toBe(0);
  const newAmount = run([{ type: "stale" }, { type: "quoted", card: "45463411", quote: q62 }], s);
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

test("with no surcharge on screen the page says what a card could carry, or that this one carries none", () => {
  expect(surchargeHint(none, false, "3.00")).toBe("A surcharge of up to 3.00% applies to credit cards. Debit cards are not surcharged.");
  expect(surchargeHint({ amount: 0, percent: null, note: "not_credit" }, false, "3.00")).toBe("No surcharge on this card");
  // Nothing to say beside a surcharge that is on screen, or while one is being looked up.
  expect(surchargeHint(q62, false, "3.00")).toBe("");
  expect(surchargeHint(none, true, "3.00")).toBe("");
});
