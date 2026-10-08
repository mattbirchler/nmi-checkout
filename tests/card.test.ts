import { test, expect } from "bun:test";
import { checkCard } from "../src/shared/card";

const now = new Date("2026-10-08T12:00:00Z");

test("a good card comes back as the gateway wants it", () => {
  expect(checkCard({ number: "4111 1111 1111 1111", expMonth: "10", expYear: "29" }, now))
    .toEqual({ ok: true, ccnumber: "4111111111111111", ccexp: "1029" });
  expect(checkCard({ number: "5431-1111-1111-1111", expMonth: "3", expYear: "2030" }, now))
    .toEqual({ ok: true, ccnumber: "5431111111111111", ccexp: "0330" });
});

test("a number that fails its check digit, is too short, or is not digits is refused", () => {
  for (const number of ["4111111111111112", "41111111", "4111 1111 1111 111x", ""]) {
    const r = checkCard({ number, expMonth: "10", expYear: "29" }, now);
    expect(r.ok ? [] : r.errors.map((e) => e.field)).toEqual(["number"]);
  }
});

test("this month is still good and last month is expired", () => {
  expect(checkCard({ number: "4111111111111111", expMonth: "10", expYear: "26" }, now).ok).toBe(true);
  const r = checkCard({ number: "4111111111111111", expMonth: "09", expYear: "26" }, now);
  expect(r.ok ? "" : r.errors[0]!.message).toBe("This card has expired");
  const month = checkCard({ number: "4111111111111111", expMonth: "13", expYear: "29" }, now);
  expect(month.ok ? "" : month.errors[0]!.field).toBe("exp");
});
