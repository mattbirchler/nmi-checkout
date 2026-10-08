import { test, expect } from "bun:test";
import { formatDay, formatExp, planTitle, priceLine } from "../src/web/manage/format";

const plan = { id: "gold", name: "Gold", amount: 2900, every: { unit: "month" as const, count: 1 }, payments: null };

test("dates, expiry and prices read the way a person says them", () => {
  expect(formatDay("2026-11-07")).toBe("7 November 2026");
  expect(formatDay(null)).toBe("");
  expect(formatExp("1029")).toBe("10/29");
  expect(formatExp(null)).toBe("");
  expect(priceLine(plan)).toBe("$29.00 every month");
  expect(priceLine({ ...plan, amount: 10000, every: { unit: "month", count: 3 } })).toBe("$100.00 every 3 months");
});

test("a plan with no name is called a subscription", () => {
  expect(planTitle(plan)).toBe("Gold");
  expect(planTitle({ ...plan, name: "" })).toBe("Subscription");
});
