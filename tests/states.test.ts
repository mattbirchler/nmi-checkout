import { test, expect } from "bun:test";
import { stateCode, US_STATES } from "../src/shared/states";
import { payBodySchema, validateSubmission } from "../src/shared/submission";
import { parseConfig } from "../src/shared/config";

test("a state is its code however it was typed", () => {
  for (const typed of ["KS", "ks", " Ks ", "Kansas", "kansas", "KANSAS "]) expect(stateCode(typed)).toBe("KS");
  expect(stateCode("new york")).toBe("NY");
  expect(stateCode("D.C.")).toBe("DC");
  expect(stateCode("District of Columbia")).toBe("DC");
  expect(stateCode("Washington DC")).toBe("DC");
  expect(stateCode("Washington")).toBe("WA");
  for (const s of US_STATES) {
    expect(stateCode(s.code)).toBe(s.code);
    expect(stateCode(s.name)).toBe(s.code);
  }
});

test("text that is no state has no code", () => {
  for (const typed of ["", "K", "Kan", "XX", "Ontario", "66044"]) expect(stateCode(typed)).toBeNull();
});

const config = () => {
  const r = parseConfig({ name: "x", charge: { type: "fixed", amount: 2500 }, fields: { billingAddress: "required" } });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.config;
};
const body = (state: string) => payBodySchema.parse({
  attemptId: crypto.randomUUID(), expectedTotal: 2500, paymentToken: "tok", name: "Ada Lovelace", email: "ada@example.com",
  billing: { address1: "1 Main St", city: "Lawrence", state, zip: "66044" },
});

test("a payment carries the state's code, typed as a code or a name", () => {
  expect(body("Kansas").billing.state).toBe("KS");
  expect(body("ks").billing.state).toBe("KS");
  expect(validateSubmission(config(), body("Kansas"), false)).toEqual([]);
});

test("a state that is not one is refused, and a missing one is asked for", () => {
  expect(validateSubmission(config(), body("Kansass"), false)).toEqual([{ field: "billing.state", message: "Enter a US state, like KS or Kansas" }]);
  expect(validateSubmission(config(), body(""), false)).toEqual([{ field: "billing.state", message: "Enter a state" }]);
});
