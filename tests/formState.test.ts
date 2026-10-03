import { test, expect } from "bun:test";
import { initialValues, toPayBody, fieldErrors, visibleFieldPaths } from "../src/web/checkout/formState";
import { parseConfig } from "../src/shared/config";
import { toPublicCheckout } from "../src/shared/public";
import { payBodySchema } from "../src/shared/submission";

const checkout = (extra: object, savedCard: any = null) => {
  const r = parseConfig({ name: "x", charge: { type: "fixed", amount: 100 }, ...extra });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return toPublicCheckout("co_1", r.config, "pk", savedCard);
};
const attemptId = crypto.randomUUID();

test("initial values preselect a saved card and the first preset", () => {
  expect(initialValues(checkout({}, { brand: "visa", last4: "1111", exp: "1029" })).useSavedCard).toBe(true);
  expect(initialValues(checkout({})).useSavedCard).toBe(false);
  expect(initialValues(checkout({ charge: { type: "custom", minimum: 500, presets: [1000, 2500] } })).amountText).toBe("10.00");
});

test("errors use server field paths", () => {
  const c = checkout({ fields: { billingAddress: "required" }, charge: { type: "custom", minimum: 500 } });
  const errors = fieldErrors({ ...initialValues(c), amountText: "2" }, c);
  expect(Object.keys(errors).sort()).toEqual(["billing.address1", "billing.city", "billing.state", "billing.zip", "customAmount", "email", "name"]);
  expect(errors.customAmount).toBe("The minimum amount is $5.00");
  expect(fieldErrors({ ...initialValues(c), amountText: "abc" }, c).customAmount).toBe("Enter an amount");
});

test("pay body passes the server schema, copies billing to shipping and omits the amount unless custom", () => {
  const c = checkout({ fields: { billingAddress: "required", shippingAddress: "required" } });
  const addr = { address1: "1 Main St", address2: "", city: "Austin", state: "TX", zip: "78701", country: "US" };
  const values = { ...initialValues(c), name: "Ada Lovelace", email: "ada@example.com", billing: addr, shippingSameAsBilling: true };
  const body = toPayBody(values, c, { attemptId, paymentToken: "tok", card: { brand: "visa", last4: "1111" } }) as any;
  expect(payBodySchema.safeParse(body).success).toBe(true);
  expect(body.shipping).toEqual(addr);
  expect(body.customAmount).toBeUndefined();
  const custom = checkout({ charge: { type: "custom", minimum: 500 } });
  expect((toPayBody({ ...initialValues(custom), amountText: "1,250.5" }, custom, { attemptId }) as any).customAmount).toBe(125050);
});

test("a saved card submission has no token", () => {
  const c = checkout({}, { brand: "visa", last4: "1111", exp: "1029" });
  const body = toPayBody(initialValues(c), c, { attemptId, paymentToken: "tok" }) as any;
  expect(body.useSavedCard).toBe(true);
  expect(body.paymentToken).toBeUndefined();
});

const optionalBillingRequiredShipping = { fields: { billingAddress: "optional", shippingAddress: "required" } };
const addressKeys = (errors: Record<string, string>) =>
  Object.keys(errors).filter((k) => k.startsWith("billing.") || k.startsWith("shipping.")).sort();

test("optional billing leaves shipping open, with its errors on the shipping fields", () => {
  const c = checkout(optionalBillingRequiredShipping);
  const values = initialValues(c);
  expect(values.shippingSameAsBilling).toBe(false);
  expect(addressKeys(fieldErrors(values, c))).toEqual(["shipping.address1", "shipping.city", "shipping.state", "shipping.zip"]);
});

test("same as billing with optional billing reports missing address parts on the billing fields", () => {
  const c = checkout(optionalBillingRequiredShipping);
  const errors = fieldErrors({ ...initialValues(c), shippingSameAsBilling: true }, c);
  expect(addressKeys(errors)).toEqual(["billing.address1", "billing.city", "billing.state", "billing.zip"]);
  expect(errors["billing.address1"]).toBe("Enter a street address");
});

test("same as billing with optional billing filled in has no address errors and ships to billing", () => {
  const c = checkout(optionalBillingRequiredShipping);
  const addr = { address1: "1 Main St", address2: "", city: "Austin", state: "TX", zip: "78701", country: "US" };
  const values = { ...initialValues(c), billing: addr, shippingSameAsBilling: true };
  expect(addressKeys(fieldErrors(values, c))).toEqual([]);
  expect((toPayBody(values, c, { attemptId, paymentToken: "tok" }) as any).shipping).toEqual(addr);
});

test("every error points at a field that is on screen", () => {
  const modes = ["off", "optional", "required"] as const;
  const partial = { address1: "", address2: "", city: "Austin", state: "", zip: "", country: "US" };
  for (const billingAddress of modes) for (const shippingAddress of modes) for (const same of [true, false]) {
    const c = checkout({
      fields: { phone: "required", billingAddress, shippingAddress, custom: [{ id: "po", label: "PO number", type: "text", required: true }] },
      content: { consents: [{ id: "terms", label: "I agree", required: true }] },
    });
    const empty = { ...initialValues(c), shippingSameAsBilling: same };
    for (const values of [empty, { ...empty, billing: partial }, { ...empty, shipping: partial }]) {
      const visible = visibleFieldPaths(values, c);
      const hidden = Object.keys(fieldErrors(values, c)).filter((k) => k !== "name" && k !== "customAmount" && !visible.has(k));
      expect({ billingAddress, shippingAddress, same, hidden }).toEqual({ billingAddress, shippingAddress, same, hidden: [] });
    }
  }
});

test("the pay body carries the surcharge the page showed and the card's BIN", () => {
  const c = checkout({});
  const values = { ...initialValues(c), name: "Ada Lovelace", email: "ada@example.com" };
  const body = toPayBody(values, c, { attemptId, paymentToken: "tok", card: { brand: "visa", last4: "1111", bin: "45463411" }, surcharge: 62 }) as any;
  expect(body.surcharge).toBe(62);
  expect(body.bin).toBe("45463411");
  expect(body.card).toEqual({ brand: "visa", last4: "1111" });
  expect(payBodySchema.parse(body).surcharge).toBe(62);

  // No surcharge is sent as zero, and a BIN the server would refuse is left out.
  const plain = toPayBody(values, c, { attemptId, paymentToken: "tok", card: { brand: "visa", last4: "1111", bin: "4111" } }) as any;
  expect(plain.surcharge).toBe(0);
  expect("bin" in plain).toBe(false);
  expect(payBodySchema.safeParse(plain).success).toBe(true);
});

test("a saved card submission carries the surcharge and no BIN", () => {
  const c = checkout({}, { brand: "visa", last4: "1111", exp: "1029" });
  const body = toPayBody({ ...initialValues(c), name: "Ada" }, c, { attemptId, surcharge: 62 }) as any;
  expect(body.useSavedCard).toBe(true);
  expect(body.surcharge).toBe(62);
  expect("bin" in body).toBe(false);
});

test("the pay body carries the total the page shows, before any surcharge", () => {
  const fixed = checkout({ charge: { type: "fixed", amount: 2500 } });
  expect((toPayBody(initialValues(fixed), fixed, { attemptId, paymentToken: "tok", surcharge: 62 }) as any).expectedTotal).toBe(2500);
  const items = checkout({ charge: { type: "items", items: [{ name: "Mug", unitAmount: 1200, quantity: 2 }], tax: 198, shipping: 500 } });
  expect((toPayBody(initialValues(items), items, { attemptId, paymentToken: "tok" }) as any).expectedTotal).toBe(3098);
  const sub = checkout({ charge: { type: "subscription", amount: 1900, interval: "month" } });
  expect((toPayBody(initialValues(sub), sub, { attemptId, paymentToken: "tok" }) as any).expectedTotal).toBe(1900);
  const custom = checkout({ charge: { type: "custom", minimum: 500 } });
  expect((toPayBody({ ...initialValues(custom), amountText: "12.34" }, custom, { attemptId, paymentToken: "tok" }) as any).expectedTotal).toBe(1234);
  // No total is on screen for an amount that is missing or too small. The body still passes the schema, for the page's own field check.
  const none = toPayBody({ ...initialValues(custom), amountText: "2" }, custom, { attemptId, paymentToken: "tok" }) as any;
  expect(none.expectedTotal).toBe(0);
  expect(payBodySchema.safeParse(none).success).toBe(true);
});
