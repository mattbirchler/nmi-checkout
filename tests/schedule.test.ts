import { test, expect } from "bun:test";
import { nextBillingDate, gatewayDate, frequencyParams } from "../src/shared/schedule";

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
