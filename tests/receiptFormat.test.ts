import { test, expect } from "bun:test";
import { formatCalendarDate, formatPaidAt, summaryRows } from "../src/web/checkout/receiptFormat";

test("a calendar date reads the same in every time zone", () => {
  const original = process.env.TZ;
  try {
    for (const zone of ["Pacific/Honolulu", "America/Los_Angeles", "UTC", "Asia/Tokyo", "Pacific/Kiritimati"]) {
      process.env.TZ = zone;
      expect(formatCalendarDate("2026-11-03")).toBe("November 3, 2026");
      expect(formatCalendarDate("2027-01-01")).toBe("January 1, 2027");
    }
  } finally {
    if (original === undefined) delete process.env.TZ; else process.env.TZ = original;
  }
});

test("dates that cannot be read are left out", () => {
  expect(formatCalendarDate("soon")).toBeNull();
  expect(formatCalendarDate("")).toBeNull();
  expect(formatPaidAt("not a date")).toBeNull();
});

test("the payment moment is a long date", () => {
  expect(formatPaidAt("2026-10-03T12:00:00.000Z")).toBe("October 3, 2026");
});

const line = (amount: number) => ({ label: "Thing", amount });

test("a single line with no tax or shipping needs no totals", () => {
  expect(summaryRows({ lines: [line(2500)], subtotal: 2500, tax: 0, shipping: 0, amount: 2500 })).toEqual([]);
});

test("several lines with no tax or shipping get a total and no subtotal", () => {
  expect(summaryRows({ lines: [line(1000), line(500)], subtotal: 1500, tax: 0, shipping: 0, amount: 1500 }))
    .toEqual([{ label: "Total", amount: 1500, kind: "total" }]);
});

test("tax and shipping are separate rows after the subtotal", () => {
  expect(summaryRows({ lines: [line(2400)], subtotal: 2400, tax: 198, shipping: 500, amount: 3098 })).toEqual([
    { label: "Subtotal", amount: 2400, kind: "sub" },
    { label: "Tax", amount: 198, kind: "sub" },
    { label: "Shipping", amount: 500, kind: "sub" },
    { label: "Total", amount: 3098, kind: "total" },
  ]);
});

test("a zero row is left out", () => {
  expect(summaryRows({ lines: [line(2400)], subtotal: 2400, tax: 0, shipping: 500, amount: 2900 }).map((r) => r.label))
    .toEqual(["Subtotal", "Shipping", "Total"]);
  expect(summaryRows({ lines: [line(2400)], subtotal: 2400, tax: 198, shipping: 0, amount: 2598 }).map((r) => r.label))
    .toEqual(["Subtotal", "Tax", "Total"]);
});

test("a receipt with no lines has no summary rows", () => {
  expect(summaryRows({ lines: [], subtotal: 700, tax: 0, shipping: 0, amount: 700 })).toEqual([]);
});

test("a surcharge is a row above the total, named with its rate", () => {
  expect(summaryRows({ lines: [line(2500)], subtotal: 2500, tax: 0, shipping: 0, amount: 2562, surcharge: 62, surchargePercent: 2.49 })).toEqual([
    { label: "Credit card surcharge (2.49%)", amount: 62, kind: "sub" },
    { label: "Total", amount: 2562, kind: "total" },
  ]);
  expect(summaryRows({ lines: [line(2400)], subtotal: 2400, tax: 198, shipping: 500, amount: 3175, surcharge: 77, surchargePercent: 2.49 })).toEqual([
    { label: "Subtotal", amount: 2400, kind: "sub" },
    { label: "Tax", amount: 198, kind: "sub" },
    { label: "Shipping", amount: 500, kind: "sub" },
    { label: "Credit card surcharge (2.49%)", amount: 77, kind: "sub" },
    { label: "Total", amount: 3175, kind: "total" },
  ]);
});

test("the rows of a surcharged receipt add up to what was charged", () => {
  const r = { lines: [line(1000), line(1400)], subtotal: 2400, tax: 198, shipping: 500, amount: 3175, surcharge: 77, surchargePercent: 2.49 };
  const rows = summaryRows(r);
  const parts = rows.filter((x) => x.label !== "Subtotal" && x.kind === "sub").reduce((n, x) => n + x.amount, 0);
  expect(r.subtotal + parts).toBe(rows.at(-1)!.amount);
});

test("a surcharge without a rate still gets its row", () => {
  expect(summaryRows({ lines: [line(2500)], subtotal: 2500, tax: 0, shipping: 0, amount: 2562, surcharge: 62, surchargePercent: null })[0])
    .toEqual({ label: "Credit card surcharge", amount: 62, kind: "sub" });
});

test("a receipt from before surcharging, or without one, has no surcharge row", () => {
  const old = { lines: [line(1000), line(500)], subtotal: 1500, tax: 0, shipping: 0, amount: 1500 };
  expect(summaryRows(old).map((r) => r.label)).toEqual(["Total"]);
  expect(summaryRows({ ...old, surcharge: 0, surchargePercent: null }).map((r) => r.label)).toEqual(["Total"]);
});
