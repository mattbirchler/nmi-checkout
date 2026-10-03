import { test, expect } from "bun:test";
import { payBodySchema, validateSubmission } from "../src/shared/submission";
import { parseConfig } from "../src/shared/config";

const config = (extra: object = {}) => {
  const r = parseConfig({ name: "x", charge: { type: "fixed", amount: 2500 }, ...extra });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.config;
};
const body = (extra: object = {}) => payBodySchema.parse({
  attemptId: crypto.randomUUID(), expectedTotal: 2500, paymentToken: "tok", name: "Ada Lovelace", email: "ada@example.com", ...extra,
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
  expect(payBodySchema.safeParse({ attemptId: "1", expectedTotal: 2500, name: "A" }).success).toBe(false);
});

test("expectedTotal is required and must be a whole number of cents within the amount limit", () => {
  expect(payBodySchema.safeParse({ attemptId: crypto.randomUUID(), expectedTotal: 2500, name: "A" }).success).toBe(true);
  expect(body({ expectedTotal: 0 }).expectedTotal).toBe(0);
  expect(body({ expectedTotal: 99_999_999 }).expectedTotal).toBe(99_999_999);
  for (const expectedTotal of [undefined, -1, 0.5, 100_000_000, "2500", null, Number.NaN]) {
    expect(payBodySchema.safeParse({ attemptId: crypto.randomUUID(), name: "A", expectedTotal }).success).toBe(false);
  }
});

test("surcharge defaults to zero and must be a whole number of cents within the amount limit", () => {
  expect(body().surcharge).toBe(0);
  expect(body({ surcharge: 62 }).surcharge).toBe(62);
  expect(body({ surcharge: 99_999_999 }).surcharge).toBe(99_999_999);
  for (const surcharge of [-1, 0.5, 100_000_000, "62", null, Number.NaN]) {
    expect(payBodySchema.safeParse({ attemptId: crypto.randomUUID(), expectedTotal: 2500, name: "A", surcharge }).success).toBe(false);
  }
});

test("bin is optional and must be 6 to 8 digits", () => {
  expect(body().bin).toBeUndefined();
  for (const bin of ["454634", "4546341", "45463411"]) expect(body({ bin }).bin).toBe(bin);
  for (const bin of ["", "45463", "454634110", "4546 34", "45463a", 454634]) {
    expect(payBodySchema.safeParse({ attemptId: crypto.randomUUID(), expectedTotal: 2500, name: "A", bin }).success).toBe(false);
  }
});

test("custom values: only the checkout's own fields, and never more than a checkout can have", () => {
  const c = config({ fields: { custom: [{ id: "po", label: "PO", type: "text" }] } });
  expect(validateSubmission(c, body({ custom: { po: "PO-9" } }), false)).toEqual([]);
  expect(validateSubmission(c, body({ custom: { po: "PO-9", other: "x" } }), false))
    .toEqual([{ field: "custom", message: "This checkout has changed. Reload the page to see the latest details." }]);
  const ten = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`f${i}`, "x"]));
  expect(payBodySchema.safeParse({ attemptId: crypto.randomUUID(), expectedTotal: 2500, name: "A", custom: ten }).success).toBe(true);
  expect(payBodySchema.safeParse({ attemptId: crypto.randomUUID(), expectedTotal: 2500, name: "A", custom: { ...ten, f10: "x" } }).success).toBe(false);
});
