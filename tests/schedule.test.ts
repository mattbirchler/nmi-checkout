import { test, expect } from "bun:test";
import { nextBillingDate, gatewayDate, frequencyParams, recurs, scheduleNote } from "../src/shared/schedule";

const d = (s: string) => new Date(`${s}T12:00:00Z`);

test("next billing date", () => {
  expect(gatewayDate(nextBillingDate("week", d("2026-10-03")))).toBe("20261010");
  expect(gatewayDate(nextBillingDate("month", d("2026-10-03")))).toBe("20261103");
  expect(gatewayDate(nextBillingDate("year", d("2026-10-03")))).toBe("20271003");
});

test("month end clamps", () => {
  expect(gatewayDate(nextBillingDate("month", d("2027-01-31")))).toBe("20270228");
  expect(gatewayDate(nextBillingDate("year", d("2028-02-29")))).toBe("20290228");
});

test("frequency params", () => {
  expect(frequencyParams("week", d("2026-10-03"))).toEqual({ day_frequency: "7" });
  expect(frequencyParams("month", d("2026-10-03"))).toEqual({ month_frequency: "1", day_of_month: "3" });
  expect(frequencyParams("year", d("2026-10-31"))).toEqual({ month_frequency: "12", day_of_month: "31" });
});

const sub = (payments: number) => ({ type: "subscription", amount: 2900, interval: "month", payments, description: "" }) as const;

test("a subscription recurs unless it has exactly one payment", () => {
  expect(recurs(sub(0))).toBe(true);
  expect(recurs(sub(2))).toBe(true);
  expect(recurs(sub(12))).toBe(true);
  expect(recurs(sub(1))).toBe(false);
  expect(recurs({ type: "fixed", amount: 2900, description: "" })).toBe(false);
});

test("the schedule note says what follows today's payment, and one payment is one payment", () => {
  expect(scheduleNote(sub(0))).toBe("Then $29.00 every month");
  expect(scheduleNote(sub(12))).toBe("Then $29.00 every month for 12 payments in total");
  expect(scheduleNote(sub(2))).toBe("Then $29.00 every month for 2 payments in total");
  expect(scheduleNote(sub(1))).toBe("1 payment in total");
});
