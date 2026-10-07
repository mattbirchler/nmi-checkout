import { test, expect } from "bun:test";
import { CHECKOUT_CHANGED, payOutcome, UNKNOWN_MESSAGE } from "../src/web/checkout/payOutcome";

const blocked = { kind: "blocked", banner: UNKNOWN_MESSAGE } as const;

test("paid redirects only to a receipt path on this site", () => {
  expect(payOutcome({ status: "paid", paymentId: "pay_1", receiptUrl: "/c/co_1/success?payment=pay_1" }))
    .toEqual({ kind: "paid", receiptUrl: "/c/co_1/success?payment=pay_1" });
  expect(payOutcome({ status: "paid" })).toEqual(blocked);
  expect(payOutcome({ status: "paid", receiptUrl: 5 })).toEqual(blocked);
  expect(payOutcome({ status: "paid", receiptUrl: "https://example.com/c/x" })).toEqual(blocked);
  expect(payOutcome({ status: "paid", receiptUrl: "//example.com/c/x" })).toEqual(blocked);
});

test("declined and error allow a retry on a new attempt", () => {
  expect(payOutcome({ status: "declined", message: "Your card was declined." }))
    .toEqual({ kind: "retry", banner: "Your card was declined.", newAttempt: true });
  expect(payOutcome({ status: "error", message: "This checkout isn't available." }))
    .toEqual({ kind: "retry", banner: "This checkout isn't available.", newAttempt: true });
  const bare = payOutcome({ status: "declined" });
  expect(bare.kind).toBe("retry");
  expect((bare as { banner?: string }).banner).toBeTruthy();
});

test("invalid carries the field errors and allows a retry on a new attempt", () => {
  const errors = [{ field: "email", message: "Enter a valid email address" }];
  expect(payOutcome({ status: "invalid", errors })).toEqual({ kind: "retry", fieldErrors: errors, newAttempt: true });
  expect(payOutcome({ status: "invalid" })).toEqual(blocked);
  expect(payOutcome({ status: "invalid", errors: [{ field: 1 }] })).toEqual(blocked);
});

test("in progress waits on the same attempt", () => {
  expect(payOutcome({ status: "in_progress", message: "This payment is already being processed." }))
    .toEqual({ kind: "wait", banner: "This payment is already being processed." });
});

test("unknown blocks with the server's message", () => {
  expect(payOutcome({ status: "unknown", message: UNKNOWN_MESSAGE })).toEqual(blocked);
});

test("anything unrecognised or malformed blocks, as if the outcome were unknown", () => {
  for (const body of [{ error: "x" }, null, undefined, "Bad Gateway", 502, [], { status: "weird" }, { status: 1 }]) {
    expect(payOutcome(body)).toEqual(blocked);
  }
});

const CHANGED = "The total changed. Review it and confirm your payment.";

test("a changed surcharge asks the customer to confirm the new total", () => {
  expect(payOutcome({ status: "surcharge_changed", surcharge: 62, percent: 2.49, total: 2562, message: CHANGED }))
    .toEqual({ kind: "confirm", surcharge: 62, percent: 2.49, total: 2562, banner: CHANGED });
  expect(payOutcome({ status: "surcharge_changed", surcharge: 0, percent: null, total: 2500, message: CHANGED }))
    .toEqual({ kind: "confirm", surcharge: 0, percent: null, total: 2500, banner: CHANGED });
  // Without the server's words the page uses its own.
  expect(payOutcome({ status: "surcharge_changed", surcharge: 62, percent: 2.49, total: 2562 }))
    .toEqual({ kind: "confirm", surcharge: 62, percent: 2.49, total: 2562, banner: CHANGED });
});

test("a changed surcharge with missing or unusable figures blocks", () => {
  const good = { status: "surcharge_changed", surcharge: 62, percent: 2.49, total: 2562, message: CHANGED };
  for (const patch of [
    { surcharge: undefined }, { surcharge: "62" }, { surcharge: -1 }, { surcharge: 0.5 }, { surcharge: Number.NaN },
    { total: undefined }, { total: "2562" }, { total: 0 }, { total: 25.62 }, { total: 61 },
    { percent: "2.49" }, { percent: undefined }, { percent: Number.NaN }, { percent: -1 },
  ]) {
    expect(payOutcome({ ...good, ...patch })).toEqual(blocked);
  }
});

test("a changed checkout blocks the form and offers a reload, with the server's sentence", () => {
  expect(payOutcome({ status: "checkout_changed", message: "This checkout has changed. Reload the page to see the latest details." }))
    .toEqual({ kind: "changed", banner: "This checkout has changed. Reload the page to see the latest details." });
  // Without a sentence the page has its own.
  expect(payOutcome({ status: "checkout_changed" })).toEqual({ kind: "changed", banner: CHECKOUT_CHANGED });
  expect(CHECKOUT_CHANGED).toBe("This checkout has changed. Reload the page to see the latest details.");
});

test("too many attempts shows the server's sentence and keeps the attempt, so the customer can try again later", () => {
  expect(payOutcome({ status: "error", code: "rate_limited", message: "Too many attempts. Wait a minute and try again." }))
    .toEqual({ kind: "wait", banner: "Too many attempts. Wait a minute and try again." });
  expect(payOutcome({ status: "error", code: "rate_limited" })).toEqual({ kind: "wait", banner: "Too many attempts. Wait a minute and try again." });
  // Any other error still starts a new attempt.
  expect(payOutcome({ status: "error", code: "something_else", message: "No." })).toEqual({ kind: "retry", banner: "No.", newAttempt: true });
});

test("a paid answer's redirect is kept only when it is a web address", () => {
  const paid = { status: "paid", paymentId: "pay_1", receiptUrl: "/c/co_1/success?payment=pay_1" };
  expect(payOutcome({ ...paid, redirectUrl: "https://shop.example/thanks?payment_id=pay_1" }))
    .toEqual({ kind: "paid", receiptUrl: paid.receiptUrl, redirectUrl: "https://shop.example/thanks?payment_id=pay_1" });
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "/relative", 7, null])
    expect(payOutcome({ ...paid, redirectUrl: bad })).toEqual({ kind: "paid", receiptUrl: paid.receiptUrl });
});
