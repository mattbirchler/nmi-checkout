import { test, expect } from "bun:test";
import { payOutcome, UNKNOWN_MESSAGE } from "../src/web/checkout/payOutcome";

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
