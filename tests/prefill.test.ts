import { test, expect } from "bun:test";
import { parseConfig } from "../src/shared/config";
import { toPublicCheckout } from "../src/shared/public";
import { fieldErrors, initialValues, toPayBody, visibleFieldPaths } from "../src/web/checkout/formState";

const parse = (extra: object) => parseConfig({ name: "x", charge: { type: "fixed", amount: 100 }, ...extra });
const checkout = (extra: object) => {
  const r = parse(extra);
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return toPublicCheckout("co_1", r.config, "pk", null);
};
const home = { address1: "1 Main St", address2: "Apt 2", city: "Lawrence", state: "Kansas", zip: "66044" };
const office = { address1: "500 Congress Ave", city: "Austin", state: "tx", zip: "78701" };
const ada = { name: "Ada Lovelace", email: "ada@example.com", phone: "785-555-0100", company: "Analytical Engines" };

test("a checkout with no details starts with an empty form", () => {
  const c = checkout({ fields: { billingAddress: "required" } });
  expect(c.prefill).toEqual({});
  const v = initialValues(c);
  expect([v.name, v.email, v.billing.address1, v.billing.state]).toEqual(["", "", "", ""]);
  expect(v.shippingSameAsBilling).toBe(true);
});

test("the form starts with the details the merchant gave, and a state given by name is its code", () => {
  const c = checkout({
    fields: { phone: "optional", company: "optional", billingAddress: "required" },
    customer: { details: { ...ada, billing: home } },
  });
  const v = initialValues(c);
  expect({ name: v.name, email: v.email, phone: v.phone, company: v.company }).toEqual(ada);
  expect(v.billing).toEqual({ ...home, state: "KS", country: "US" });
  // Nothing is left for the customer to type but the card.
  expect(fieldErrors(v, c)).toEqual({});
  expect((toPayBody(v, c, { attemptId: crypto.randomUUID(), paymentToken: "tok" }) as any).billing.state).toBe("KS");
});

test("a detail whose field the checkout does not show never reaches the page", () => {
  const c = checkout({ fields: { email: "off" }, customer: { details: { ...ada, billing: home, shipping: office } } });
  expect(c.prefill).toEqual({ name: "Ada Lovelace" });
});

test("empty details are the same as none", () => {
  const c = checkout({ fields: { billingAddress: "required" }, customer: { details: { name: " ", email: "", billing: { city: "" } } } });
  expect(c.prefill).toEqual({});
});

test("a shipping address that is not the billing one starts with its fields open", () => {
  const fields = { billingAddress: "required", shippingAddress: "required" };
  const elsewhere = checkout({ fields, customer: { details: { billing: home, shipping: office } } });
  const v = initialValues(elsewhere);
  expect(v.shippingSameAsBilling).toBe(false);
  expect(v.shipping.state).toBe("TX");
  expect(visibleFieldPaths(v, elsewhere).has("shipping.city")).toBe(true);
  expect((toPayBody(v, elsewhere, { attemptId: crypto.randomUUID(), paymentToken: "tok" }) as any).shipping.city).toBe("Austin");

  const same = checkout({ fields, customer: { details: { billing: home, shipping: home } } });
  expect(initialValues(same).shippingSameAsBilling).toBe(true);
  const billingOnly = checkout({ fields, customer: { details: { billing: home } } });
  expect(initialValues(billingOnly).shippingSameAsBilling).toBe(true);
});

test("details that could not be right are refused when the checkout is made", () => {
  const r = parse({ customer: { details: { email: "nope", phone: "abc", billing: { state: "Kansass" } } } });
  expect(r.ok).toBe(false);
  if (r.ok) return;
  expect(r.errors).toEqual([
    { field: "customer.details.email", message: "Enter a valid email address" },
    { field: "customer.details.phone", message: "Enter a valid phone number" },
    { field: "customer.details.billing.state", message: "Enter a US state, like KS or Kansas" },
  ]);
});
