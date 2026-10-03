import { test, expect } from "bun:test";
import { payBodySchema, validateSubmission } from "../src/shared/submission";
import { parseConfig } from "../src/shared/config";

const config = (extra: object = {}) => {
  const r = parseConfig({ name: "x", charge: { type: "fixed", amount: 2500 }, ...extra });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.config;
};
const body = (extra: object = {}) => payBodySchema.parse({
  attemptId: crypto.randomUUID(), paymentToken: "tok", name: "Ada Lovelace", email: "ada@example.com", ...extra,
});
const fieldsOf = (errors: { field: string }[]) => errors.map((e) => e.field).sort();

test("a complete submission has no errors", () => {
  expect(validateSubmission(config(), body(), false)).toEqual([]);
});

test("required standard fields", () => {
  const c = config({ fields: { phone: "required", company: "required", billingAddress: "required" } });
  const errors = validateSubmission(c, body({ email: "" }), false);
  expect(fieldsOf(errors)).toEqual([
    "billing.address1", "billing.city", "billing.state", "billing.zip", "company", "email", "phone",
  ]);
});

test("optional fields may be blank but must be valid when present", () => {
  const c = config({ fields: { email: "optional" } });
  expect(validateSubmission(c, body({ email: "" }), false)).toEqual([]);
  expect(fieldsOf(validateSubmission(c, body({ email: "nope" }), false))).toEqual(["email"]);
});

test("name is always required", () => {
  expect(fieldsOf(validateSubmission(config(), body({ name: "  " }), false))).toEqual(["name"]);
});

test("custom fields and consents", () => {
  const c = config({
    fields: { custom: [
      { id: "po", label: "PO number", type: "text", required: true },
      { id: "size", label: "Size", type: "dropdown", options: ["S", "M"], required: true },
      { id: "gift", label: "Gift", type: "checkbox" },
    ] },
    content: { consents: [{ id: "terms", label: "I agree", required: true }] },
  });
  expect(fieldsOf(validateSubmission(c, body(), false))).toEqual(["consents.terms", "custom.po", "custom.size"]);
  expect(fieldsOf(validateSubmission(c, body({ custom: { po: "1", size: "XL" }, consents: ["terms"] }), false)))
    .toEqual(["custom.size"]);
  expect(validateSubmission(c, body({ custom: { po: "1", size: "M", gift: true }, consents: ["terms"] }), false)).toEqual([]);
});

test("payment method", () => {
  expect(fieldsOf(validateSubmission(config(), body({ paymentToken: undefined }), false))).toEqual(["payment"]);
  expect(fieldsOf(validateSubmission(config(), body({ paymentToken: undefined, useSavedCard: true }), false))).toEqual(["payment"]);
  expect(validateSubmission(config(), body({ paymentToken: undefined, useSavedCard: true }), true)).toEqual([]);
});

test("attemptId must be a uuid", () => {
  expect(payBodySchema.safeParse({ attemptId: "1", name: "A" }).success).toBe(false);
});
