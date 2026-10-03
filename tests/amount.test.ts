import { test, expect } from "bun:test";
import { computeTotals, AmountError, formatMoney, toGatewayAmount, parseAmountInput } from "../src/shared/amount";

test("fixed", () => {
  const t = computeTotals({ type: "fixed", amount: 2500, description: "Invoice 1042" });
  expect(t.total).toBe(2500);
  expect(t.lines).toEqual([{ label: "Invoice 1042", amount: 2500 }]);
});

test("items add tax and shipping", () => {
  const t = computeTotals({
    type: "items",
    items: [{ name: "Mug", unitAmount: 1200, quantity: 2 }, { name: "Bag", unitAmount: 999, quantity: 1 }],
    tax: 272, shipping: 500,
  });
  expect(t.subtotal).toBe(3399);
  expect(t.total).toBe(4171);
  expect(t.lines[0]).toEqual({ label: "Mug", detail: "Qty 2", amount: 2400 });
});

test("custom amount must be an integer at or above the minimum", () => {
  const charge = { type: "custom" as const, minimum: 500, presets: [], description: "" };
  expect(computeTotals(charge, 500).total).toBe(500);
  expect(() => computeTotals(charge, 499)).toThrow(AmountError);
  expect(() => computeTotals(charge, undefined)).toThrow(AmountError);
  expect(() => computeTotals(charge, 10.5)).toThrow(AmountError);
  expect(() => computeTotals(charge, 100_000_000)).toThrow(AmountError);
});

test("subscription charges the plan amount today", () => {
  const t = computeTotals({ type: "subscription", amount: 1900, interval: "month", payments: 0, description: "" });
  expect(t.total).toBe(1900);
});

test("formatting", () => {
  expect(formatMoney(123456)).toBe("$1,234.56");
  expect(toGatewayAmount(5)).toBe("0.05");
  expect(toGatewayAmount(123456)).toBe("1234.56");
});

test("parseAmountInput", () => {
  expect(parseAmountInput("25")).toBe(2500);
  expect(parseAmountInput("$25.5")).toBe(2550);
  expect(parseAmountInput("1,000.50")).toBe(100050);
  expect(parseAmountInput(" 19.99 ")).toBe(1999);
  expect(parseAmountInput("0.07")).toBe(7);
  for (const bad of ["", "abc", "-5", "25.555", "1.2.3", "1e3", "999999999"]) {
    expect(parseAmountInput(bad)).toBeNull();
  }
});
