import { test, expect } from "bun:test";
import { formatDay, formatExp, planTitle, priceLine, shapeExp } from "../src/web/manage/format";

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

test("an expiry is shaped as it is typed, pasted or filled in", () => {
  expect(shapeExp("1")).toBe("1");
  expect(shapeExp("11")).toBe("11");
  expect(shapeExp("113")).toBe("11 / 3");
  expect(shapeExp("1130")).toBe("11 / 30");
  // A browser's autofill and a paste often carry the whole year, or a month without its zero.
  expect(shapeExp("11/2030")).toBe("11 / 2030");
  expect(shapeExp("112030")).toBe("11 / 2030");
  expect(shapeExp("1/30")).toBe("01 / 30");
  expect(shapeExp("5")).toBe("05");
  expect(shapeExp("530")).toBe("05 / 30");
  // Deleting back over the slash leaves the month.
  expect(shapeExp("11 / ")).toBe("11");
  expect(shapeExp("ab")).toBe("");
});
