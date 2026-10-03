import { test, expect } from "bun:test";
import { amountAt, COUNT_DURATION } from "../src/web/checkout/countUp";

test("the count starts at the old amount and ends exactly on the new one", () => {
  expect(amountAt(2500, 10000, 0)).toBe(2500);
  expect(amountAt(2500, 10000, 1)).toBe(10000);
  expect(amountAt(10000, 2500, 1)).toBe(2500);
});

test("every step is a whole number of cents between the two amounts", () => {
  let last = 2500;
  for (let i = 0; i <= 20; i++) {
    const v = amountAt(2500, 10000, i / 20);
    expect(Number.isInteger(v)).toBe(true);
    expect(v).toBeGreaterThanOrEqual(last);
    expect(v).toBeLessThanOrEqual(10000);
    last = v;
  }
});

test("it eases out: most of the distance is covered in the first half", () => {
  expect(amountAt(0, 10000, 0.5)).toBeGreaterThan(7000);
});

test("progress outside the range is clamped", () => {
  expect(amountAt(100, 200, -1)).toBe(100);
  expect(amountAt(100, 200, 3)).toBe(200);
});

test("the count takes about 200ms", () => {
  expect(COUNT_DURATION).toBe(200);
});
