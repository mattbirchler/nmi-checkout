import { test, expect } from "bun:test";
import { parseConfig, type CheckoutConfig } from "../src/shared/config";
import { describePayment } from "../src/web/merchant/editor/PaymentSection";
import { accountAnswerFor, applySurcharge, previewSurcharge, settleSurcharge, surchargeToggleState, UNREADABLE, type SurchargeAccount } from "../src/web/merchant/surchargeToggle";

function config(extra: object = {}): CheckoutConfig {
  const r = parseConfig({ name: "x", charge: { type: "fixed", amount: 2500 }, ...extra });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.config;
}
const subscription = { type: "subscription", amount: 2500, interval: "month" };
const live = (extra: object = {}) => config({ mode: "live", ...extra });
const surcharging = (extra: object = {}) => live({ fields: { billingAddress: "required" }, surcharge: { enabled: true }, ...extra });

const enrolled: SurchargeAccount = { available: true, enabled: true, displayPercent: "3.00" };
const notEnrolled: SurchargeAccount = { available: true, enabled: false, displayPercent: null };
const unavailable: SurchargeAccount = { available: false, enabled: false, displayPercent: null };

test("a live checkout on an enrolled account can turn surcharging on, and is told the most a card pays", () => {
  expect(surchargeToggleState(live(), enrolled)).toEqual({
    canEnable: true, note: "Up to 3.00% on credit cards. Each card's rate can be lower, and debit cards are never surcharged.",
  });
});

test("a test checkout cannot, whatever its account says, and the test account's rate is never shown", () => {
  const state = surchargeToggleState(config(), { available: true, enabled: true, displayPercent: "2.80" });
  expect(state).toEqual({ canEnable: false, note: "Surcharging applies to live checkouts only. Switch this checkout to Live to turn it on." });
  expect(state.note).not.toContain("2.80");
});

test("a subscription cannot, and that is the reason given even in test mode", () => {
  const note = "Not available for subscriptions.";
  expect(surchargeToggleState(live({ charge: subscription }), enrolled)).toEqual({ canEnable: false, note });
  expect(surchargeToggleState(config({ charge: subscription }), enrolled)).toEqual({ canEnable: false, note });
});

test("an account that could not be asked", () => {
  const note = "Couldn't read this account's surcharge settings.";
  expect(UNREADABLE).toBe(note);
  expect(surchargeToggleState(live(), null)).toEqual({ canEnable: false, note });
  expect(surchargeToggleState(live(), unavailable)).toEqual({ canEnable: false, note });
  // Enrolled with no rate to show is an answer that cannot be used.
  expect(surchargeToggleState(live(), { available: true, enabled: true, displayPercent: null })).toEqual({ canEnable: false, note });
});

test("an account that is not enrolled", () => {
  expect(surchargeToggleState(live(), notEnrolled)).toEqual({
    canEnable: false, note: "This account isn't enrolled in Surcharge Plus or Premium.",
  });
});

test("no note has an em dash", () => {
  const notes = [
    surchargeToggleState(live(), enrolled), surchargeToggleState(config(), enrolled), surchargeToggleState(live(), null),
    surchargeToggleState(live(), notEnrolled), surchargeToggleState(live({ charge: subscription }), enrolled),
  ].map((s) => s.note);
  for (const note of notes) expect(note).not.toContain("—");
});

test("turning surcharging on requires the billing address, and the result can be saved", () => {
  for (const billingAddress of ["off", "optional", "required"] as const) {
    const draft = live({ fields: { billingAddress } });
    applySurcharge(draft, true);
    expect(draft.surcharge.enabled).toBe(true);
    expect(draft.fields.billingAddress).toBe("required");
    expect(parseConfig(draft).ok).toBe(true);
  }
});

test("turning it off only clears the flag", () => {
  const draft = surcharging();
  applySurcharge(draft, false);
  expect(draft.surcharge.enabled).toBe(false);
  expect(draft.fields.billingAddress).toBe("required");
  expect(parseConfig(draft).ok).toBe(true);
});

test("switching a surcharging checkout to test turns surcharging off, and it can still be saved", () => {
  const draft = surcharging();
  draft.mode = "test";
  expect(parseConfig(draft).ok).toBe(false);
  expect(settleSurcharge(draft)).toBe(true);
  expect(draft.surcharge.enabled).toBe(false);
  expect(draft.fields.billingAddress).toBe("required");
  expect(parseConfig(draft).ok).toBe(true);
});

test("changing a surcharging checkout to a subscription turns surcharging off", () => {
  const draft = surcharging();
  draft.charge = { type: "subscription", amount: 2500, interval: "month", payments: 0, description: "" };
  expect(parseConfig(draft).ok).toBe(false);
  expect(settleSurcharge(draft)).toBe(true);
  expect(draft.surcharge.enabled).toBe(false);
  expect(parseConfig(draft).ok).toBe(true);
});

test("a checkout that may surcharge is left alone, and so is one with surcharging off", () => {
  const on = surcharging();
  expect(settleSurcharge(on)).toBe(false);
  expect(on.surcharge.enabled).toBe(true);
  for (const off of [config(), live(), config({ charge: subscription })]) {
    const before = structuredClone(off);
    expect(settleSurcharge(off)).toBe(false);
    expect(off).toEqual(before);
  }
});

test("the preview shows the disclosure only when a customer would see it", () => {
  expect(previewSurcharge(surcharging(), enrolled)).toEqual({ displayPercent: "3.00" });
  // Off, not enrolled, not known, or still being looked up: nothing.
  expect(previewSurcharge(live({ fields: { billingAddress: "required" } }), enrolled)).toBeNull();
  expect(previewSurcharge(surcharging(), notEnrolled)).toBeNull();
  expect(previewSurcharge(surcharging(), unavailable)).toBeNull();
  expect(previewSurcharge(surcharging(), null)).toBeNull();
  expect(previewSurcharge(config(), enrolled)).toBeNull();
  // Drafts the schema would refuse say nothing either, whatever the account answers.
  const test = surcharging();
  test.mode = "test";
  expect(previewSurcharge(test, enrolled)).toBeNull();
  const sub = surcharging();
  sub.charge = { type: "subscription", amount: 2500, interval: "month", payments: 0, description: "" };
  expect(previewSurcharge(sub, enrolled)).toBeNull();
  const optional = surcharging();
  optional.fields.billingAddress = "optional";
  expect(previewSurcharge(optional, enrolled)).toBeNull();
});

test("the section's header says when a surcharge is on, and when one was turned off", () => {
  expect(describePayment(config())).toBe("Card, Apple Pay, Google Pay");
  expect(describePayment(config({ wallets: { applePay: false, googlePay: false } }))).toBe("Card");
  // No wallet is offered where a surcharge applies.
  expect(describePayment(surcharging())).toBe("Card, with a credit card surcharge");
  expect(describePayment(surcharging({ customer: { offerSave: true } }))).toBe("Card, with the option to save a card and a credit card surcharge");
  expect(describePayment(config({ customer: { offerSave: true }, wallets: { applePay: false } }))).toBe("Card, Google Pay, with the option to save a card");
  expect(describePayment(config(), true)).toBe("Card, Apple Pay, Google Pay. Surcharging was turned off");
});

test("an account's answer counts only for the mode it was asked about", () => {
  const testAccount: SurchargeAccount = { available: true, enabled: true, displayPercent: "2.80" };
  // Still being asked: nothing held, or what is held is the other mode's answer (the render just after Test becomes Live).
  expect(accountAnswerFor("live", null)).toBeUndefined();
  expect(accountAnswerFor("live", { mode: "test", answer: testAccount })).toBeUndefined();
  expect(accountAnswerFor("test", { mode: "live", answer: enrolled })).toBeUndefined();
  expect(accountAnswerFor("live", { mode: "live", answer: enrolled })).toBe(enrolled);
  // No answer came for this mode: null, which is not the same as still asking.
  expect(accountAnswerFor("live", { mode: "live", answer: null })).toBeNull();
  expect(accountAnswerFor("live", { mode: "test", answer: null })).toBeUndefined();
});
