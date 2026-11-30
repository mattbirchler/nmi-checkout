import { test, expect, afterEach, beforeEach } from "bun:test";
import { asShown, startTestServer, stubGateway, json } from "./helpers";
import { lineItemParams, lineItems } from "../src/server/lineItems";
import { computeTotals } from "../src/shared/amount";
import { parseConfig, type Charge } from "../src/shared/config";

const chargeOf = (charge: object): Charge => {
  const r = parseConfig({ name: "x", charge });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.config.charge;
};
const lines = (charge: object) => { const c = chargeOf(charge); return lineItems(c, computeTotals(c, 1500)); };

test("each item is a line with a code, a unit and its share of the order's tax", () => {
  const got = lines({
    type: "items", tax: 611, shipping: 700,
    items: [{ name: "Stoneware mug", unitAmount: 2800, quantity: 2 }, { name: "Linen tea towel", unitAmount: 1800, quantity: 1 }],
  });
  expect(got).toEqual([
    { productCode: "001", description: "Stoneware mug", commodityCode: "", unitOfMeasure: "EACH", unitCost: 2800, quantity: 2, total: 5600, tax: 462 },
    { productCode: "002", description: "Linen tea towel", commodityCode: "", unitOfMeasure: "EACH", unitCost: 1800, quantity: 1, total: 1800, tax: 149 },
  ]);
});

test("the tax shared among lines always adds up to the order's tax", () => {
  for (const tax of [0, 1, 2, 7, 100, 611, 999]) {
    const got = lines({
      type: "items", tax,
      items: [{ name: "A", unitAmount: 333, quantity: 3 }, { name: "B", unitAmount: 1, quantity: 1 }, { name: "C", unitAmount: 0, quantity: 2 }, { name: "D", unitAmount: 4999, quantity: 1 }],
    });
    expect(got.reduce((sum, l) => sum + l.tax, 0)).toBe(tax);
    expect(got.every((l) => l.tax >= 0)).toBe(true);
  }
});

test("a line uses the merchant's own code, commodity code, unit and tax when given", () => {
  const got = lines({
    type: "items", tax: 500,
    items: [
      { name: "Beans", unitAmount: 1900, quantity: 2, productCode: "ETH-12", commodityCode: "50201706", unitOfMeasure: "BAG", taxAmount: 314 },
      { name: "Gift card", unitAmount: 2500, quantity: 1 },
    ],
  });
  expect(got[0]).toMatchObject({ productCode: "ETH-12", commodityCode: "50201706", unitOfMeasure: "BAG", tax: 314 });
  // Once any line names its tax, a line that names none has none: the rest is not spread.
  expect(got[1]).toMatchObject({ productCode: "002", tax: 0 });
});

test("a linked product's SKU is its code and its own tax is on its line", () => {
  const got = lines({ type: "items", tax: 0, items: [{ name: "Tee", unitAmount: 3000, quantity: 2, sku: "TEE-1", unitTax: 100 }] });
  expect(got[0]).toMatchObject({ productCode: "TEE-1", tax: 200 });
});

test("a charge that is not a list of items is one line for the whole amount", () => {
  expect(lines({ type: "fixed", amount: 48500, description: "Invoice 2026-1042" })).toEqual([
    { productCode: "001", description: "Invoice 2026-1042", commodityCode: "", unitOfMeasure: "EACH", unitCost: 48500, quantity: 1, total: 48500, tax: 0 },
  ]);
  expect(lines({ type: "custom", minimum: 500 })[0]).toMatchObject({ description: "Payment", unitCost: 1500, total: 1500 });
});

test("lines become the gateway's numbered fields, counted from 1", () => {
  const p = lineItemParams(lines({
    type: "items", tax: 462,
    items: [{ name: "Stoneware mug", unitAmount: 2800, quantity: 2, productCode: "MUG", commodityCode: "4812" }],
  }));
  expect(p).toEqual({
    item_product_code_1: "MUG", item_description_1: "Stoneware mug", item_commodity_code_1: "4812", item_unit_of_measure_1: "EACH",
    item_unit_cost_1: "28.00", item_quantity_1: "2", item_total_amount_1: "56.00", item_tax_amount_1: "4.62", item_tax_rate_1: "8.25",
  });
});

test("line taxes may not come to more than the order's tax, and an exempt order has no tax", () => {
  const over = parseConfig({ name: "x", charge: { type: "items", tax: 100, items: [{ name: "A", unitAmount: 1000, quantity: 1, taxAmount: 101 }] } });
  expect(over.ok ? [] : over.errors).toEqual([{ field: "charge.tax", message: "The tax on the items adds up to more than the order's tax" }]);
  const exempt = parseConfig({ name: "x", charge: { type: "items", tax: 100, taxExempt: true, items: [{ name: "A", unitAmount: 1000, quantity: 1 }] } });
  expect(exempt.ok ? [] : exempt.errors).toEqual([{ field: "charge.taxExempt", message: "A tax exempt order cannot have tax" }]);
});

test("an order ID or PO number is set by the merchant or asked of the customer, not both", () => {
  const r = parseConfig({
    name: "x", charge: { type: "fixed", amount: 100 }, fields: { orderId: "optional", poNumber: "required" },
    references: { orderId: "TG-1", poNumber: "PO-9" },
  });
  expect(r.ok ? [] : r.errors.map((e) => e.field)).toEqual(["references.orderId", "references.poNumber"]);
});

// ---- Through the server, to the gateway. ----

let s: ReturnType<typeof startTestServer>;
beforeEach(() => { s = startTestServer({ gateway: stubGateway() }); });
afterEach(() => s.stop());
const create = async (config: object) => (await (await fetch(`${s.url}/api/checkouts`, json("POST", { name: "x", ...config }))).json()).id as string;
const pay = async (id: string, extra: object = {}) => {
  const body = { attemptId: crypto.randomUUID(), paymentToken: "tok", name: "Ada Lovelace", email: "ada@example.com", ...extra };
  const res = await fetch(`${s.url}/api/checkouts/${id}/pay`, json("POST", asShown(s.db, id, body)));
  return res.json();
};

test("a sale carries its line items, tax, delivery ZIP and the merchant's references to the gateway", async () => {
  const id = await create({
    charge: {
      type: "items", tax: 611, shipping: 700, commodityCode: "5499",
      items: [{ name: "Stoneware mug", unitAmount: 2800, quantity: 2, productCode: "MUG" }, { name: "Linen tea towel", unitAmount: 1800, quantity: 1 }],
    },
    fields: { shippingAddress: "required" },
    references: { orderId: "TG-10432", poNumber: "PO-77" },
  });
  const paid = await pay(id, { shipping: { address1: "1 Main St", city: "Lawrence", state: "KS", zip: "66044" } });
  expect(paid.status).toBe("paid");
  const sale = (s.gateway as ReturnType<typeof stubGateway>).calls[0]!;
  expect(sale).toMatchObject({
    amount: "87.11", tax: "6.11", shipping: "7.00", orderid: "TG-10432", ponumber: "PO-77",
    summary_commodity_code: "5499", shipping_postal: "66044",
    item_product_code_1: "MUG", item_description_1: "Stoneware mug", item_quantity_1: "2", item_unit_cost_1: "28.00",
    item_total_amount_1: "56.00", item_tax_amount_1: "4.62",
    item_product_code_2: "002", item_description_2: "Linen tea towel", item_total_amount_2: "18.00", item_tax_amount_2: "1.49",
  });
  // The payment's own ID still travels with the sale when the order ID is the merchant's.
  expect(sale.merchant_defined_field_20).toBe(paid.paymentId);
  const receipt = await (await fetch(`${s.url}/api/payments/${paid.paymentId}/receipt`)).json();
  expect(receipt).toMatchObject({ orderId: "TG-10432", poNumber: "PO-77" });
});

test("tax is always said: nothing as 0.00, and an exempt order as a negative amount", async () => {
  const gateway = s.gateway as ReturnType<typeof stubGateway>;
  await pay(await create({ charge: { type: "fixed", amount: 2500, description: "Invoice 7" } }));
  expect(gateway.calls[0]).toMatchObject({ tax: "0.00", item_description_1: "Invoice 7", item_total_amount_1: "25.00", item_quantity_1: "1" });
  await pay(await create({ charge: { type: "items", taxExempt: true, items: [{ name: "A", unitAmount: 1000, quantity: 1 }] } }));
  expect(gateway.calls[1]!.tax).toBe("-1.00");
});
