import { test, expect } from "bun:test";
import { centsToInput, inputToCents } from "../src/web/merchant/editor/MoneyInput";

test("cents are shown as dollars with two decimals", () => {
  expect(centsToInput(2500)).toBe("25.00");
  expect(centsToInput(5)).toBe("0.05");
  expect(centsToInput(0)).toBe("0.00");
  expect(centsToInput(100050)).toBe("1,000.50");
});

test("typed dollars become cents", () => {
  expect(inputToCents("25.00")).toBe(2500);
  expect(inputToCents("25")).toBe(2500);
  expect(inputToCents("1,000.5")).toBe(100050);
  expect(inputToCents(" $12.34 ")).toBe(1234);
});

test("what is shown reads back as the same amount", () => {
  for (const cents of [1, 99, 2500, 100050, 99_999_999]) expect(inputToCents(centsToInput(cents))).toBe(cents);
});

test("an amount still being typed counts as soon as it reads as one", () => {
  expect(inputToCents("25.")).toBe(2500);
  expect(inputToCents(".5")).toBe(50);
});

test("text that is not an amount is null", () => {
  for (const text of ["", "  ", ".", "abc", "12.345", "-5", "1e3", "100000000"]) expect(inputToCents(text)).toBeNull();
});
