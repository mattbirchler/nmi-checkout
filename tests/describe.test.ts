import { test, expect } from "bun:test";
import type { Charge } from "../src/shared/config";
import { describeCharge, describeEdited, thumbAmount } from "../src/web/merchant/describe";

test("a fixed charge", () => {
  expect(describeCharge({ type: "fixed", amount: 48500, description: "" })).toBe("$485.00 one time");
});

test("an items charge counts quantities and totals with tax and shipping", () => {
  const charge: Charge = {
    type: "items",
    items: [
      { name: "Stoneware mug", unitAmount: 2800, quantity: 2 },
      { name: "Linen tea towel", unitAmount: 1300, quantity: 1 },
    ],
    tax: 611, shipping: 700,
  };
  expect(describeCharge(charge)).toBe("3 items, $82.11");
});

test("a single item is singular", () => {
  const charge: Charge = { type: "items", items: [{ name: "Print", unitAmount: 4000, quantity: 1 }], tax: 0, shipping: 0 };
  expect(describeCharge(charge)).toBe("1 item, $40.00");
});

test("a custom charge", () => {
  expect(describeCharge({ type: "custom", minimum: 500, presets: [2500], description: "" }))
    .toBe("Customer chooses, from $5.00");
});

test("a subscription until cancelled", () => {
  expect(describeCharge({ type: "subscription", amount: 2900, interval: "month", payments: 0, description: "" }))
    .toBe("$29.00 per month");
});

test("a subscription with a payment count", () => {
  expect(describeCharge({ type: "subscription", amount: 2900, interval: "month", payments: 12, description: "" }))
    .toBe("$29.00 per month, 12 payments");
});

test("a subscription with one payment is described as the single payment it is", () => {
  const once = { type: "subscription", amount: 9900, interval: "year", payments: 1, description: "" } as const;
  expect(describeCharge(once)).toBe("$99.00, 1 payment");
  expect(thumbAmount(once)).toEqual({ amount: "$99" });
});

const now = new Date("2026-10-03T15:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

test("edited under a minute ago is just now", () => {
  expect(describeEdited(ago(0), now)).toBe("Edited just now");
  expect(describeEdited(ago(59_000), now)).toBe("Edited just now");
});

test("a time in the future (clock skew) is just now", () => {
  expect(describeEdited(ago(-5 * MIN), now)).toBe("Edited just now");
});

test("edited minutes ago", () => {
  expect(describeEdited(ago(MIN), now)).toBe("Edited 1 minute ago");
  expect(describeEdited(ago(5 * MIN + 20_000), now)).toBe("Edited 5 minutes ago");
  expect(describeEdited(ago(59 * MIN), now)).toBe("Edited 59 minutes ago");
});

test("edited hours ago", () => {
  expect(describeEdited(ago(HOUR), now)).toBe("Edited 1 hour ago");
  expect(describeEdited(ago(23 * HOUR + 59 * MIN), now)).toBe("Edited 23 hours ago");
});

test("edited days ago", () => {
  expect(describeEdited(ago(DAY), now)).toBe("Edited 1 day ago");
  expect(describeEdited(ago(6 * DAY), now)).toBe("Edited 6 days ago");
});

test("a week or more shows the date, with the year only when it differs", () => {
  expect(describeEdited("2026-09-12T12:00:00Z", now)).toBe("Edited Sep 12");
  expect(describeEdited("2025-12-02T12:00:00Z", now)).toBe("Edited Dec 2, 2025");
});

test("an unreadable time says nothing", () => {
  expect(describeEdited("not a date", now)).toBe("");
});

test("a miniature shows a short amount, without cents when there are none", () => {
  expect(thumbAmount({ type: "fixed", amount: 48500, description: "" })).toEqual({ amount: "$485" });
  expect(thumbAmount({ type: "fixed", amount: 4850, description: "" })).toEqual({ amount: "$48.50" });
  expect(thumbAmount({ type: "subscription", amount: 2900, interval: "month", payments: 0, description: "" })).toEqual({ amount: "$29", per: "mo" });
});

test("a large amount is shortened so it fits the miniature", () => {
  expect(thumbAmount({ type: "subscription", amount: 1248000, interval: "month", payments: 0, description: "" })).toEqual({ amount: "$12.5K", per: "mo" });
  expect(thumbAmount({ type: "fixed", amount: 99_999_999, description: "" })).toEqual({ amount: "$1M" });
  expect(thumbAmount({ type: "fixed", amount: 999_900, description: "" })).toEqual({ amount: "$9,999" });
  expect(thumbAmount({ type: "fixed", amount: 123_456, description: "" })).toEqual({ amount: "$1,235" });
});

test("a custom amount shows its first preset, or the minimum", () => {
  expect(thumbAmount({ type: "custom", minimum: 500, presets: [2500, 5000], description: "" })).toEqual({ amount: "$25" });
  expect(thumbAmount({ type: "custom", minimum: 500, presets: [], description: "" })).toEqual({ amount: "$5" });
});
