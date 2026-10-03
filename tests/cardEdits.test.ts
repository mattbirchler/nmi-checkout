import { test, expect } from "bun:test";
import { lookupIsNewCard, numberReport, readLookup, reportIsEdit } from "../src/web/checkout/cardEdits";

/*
  A click on the pay button that is waiting for the surcharge is dropped when the card fields change. These are
  the decisions about what counts as a change, from what Collect.js reports.
*/

test("a validation report that differs from the field's last one is an edit", () => {
  // The first report for a field, and a field that turns valid or invalid.
  expect(reportIsEdit(undefined, { ok: true, message: "Success" })).toBe(true);
  expect(reportIsEdit(undefined, { ok: false, message: "Field is empty" })).toBe(true);
  expect(reportIsEdit({ ok: true, message: "Success" }, { ok: false, message: "Invalid card number" })).toBe(true);
  expect(reportIsEdit({ ok: false, message: "Invalid card number" }, { ok: true, message: "Success" })).toBe(true);
  // Still invalid, for another reason.
  expect(reportIsEdit({ ok: false, message: "Invalid card number" }, { ok: false, message: "Field is empty" })).toBe(true);
});

test("a repeated report is not an edit: Collect.js sends one whenever a field is left, as clicking the pay button does", () => {
  expect(reportIsEdit({ ok: true, message: "Success" }, { ok: true, message: "Success" })).toBe(false);
  expect(reportIsEdit({ ok: false, message: "Field is empty" }, { ok: false, message: "Field is empty" })).toBe(false);
});

test("a lookup that names another card is a change, and one that names the same card again is not", () => {
  expect(lookupIsNewCard("411111", "555555")).toBe(true);
  expect(lookupIsNewCard("45463411", "45397850")).toBe(true);
  expect(lookupIsNewCard("411111", "411111")).toBe(false);
  // Six digits and eight digits of one number are the same card.
  expect(lookupIsNewCard("454634", "45463411")).toBe(false);
  expect(lookupIsNewCard("45463411", "454634")).toBe(false);
  // The first lookup for a number names the card that was typed. Nothing changed.
  expect(lookupIsNewCard(undefined, "411111")).toBe(false);
});

test("what a validation report says about the number field", () => {
  expect(numberReport(true, "Success")).toBe("complete");
  expect(numberReport(false, "Field is empty")).toBe("empty");
  expect(numberReport(false, "Card number field is empty")).toBe("empty");
  // Any other failure is a number that is there and not complete: it is being edited.
  expect(numberReport(false, "Invalid card number")).toBe("edited");
  expect(numberReport(false, "")).toBe("edited");
});

test("only a lookup with a BIN names a card", () => {
  expect(readLookup({ bin: "411111", type: "visa", category: "credit" }))
    .toEqual({ named: { surcharge: undefined, type: "visa", bin: "411111", category: "credit" } });
  const block = { allowed: true, max_percent: 2.49, max_amount: 0.62, applied_cap: "merchant_cap" };
  expect(readLookup({ bin: "45463411", type: "visa", surcharge: block }))
    .toEqual({ named: { surcharge: block, type: "visa", bin: "45463411", category: undefined } });
  expect(readLookup({ bin: "411111" })).toEqual({ named: { surcharge: undefined, type: undefined, bin: "411111", category: undefined } });
});

test("a lookup with a type and no BIN is only a brand mark, and an empty one is nothing", () => {
  expect(readLookup({ type: "visa" })).toEqual({ brand: "visa" });
  expect(readLookup({ type: "visa", bin: "" })).toEqual({ brand: "visa" });
  expect(readLookup({ type: "visa", bin: null, category: "credit" })).toEqual({ brand: "visa" });
  for (const nothing of [null, undefined, {}, { bin: null, type: null }, { bin: "", type: "" }, "visa", 5])
    expect(readLookup(nothing)).toBeNull();
});
