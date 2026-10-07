import { test, expect, afterEach, beforeEach } from "bun:test";
import { asShown, json, startTestServer } from "./helpers";
import { computeTotals } from "../src/shared/amount";
import { parseConfig } from "../src/shared/config";
import { itemFor, linkItems, type Product } from "../src/shared/products";
import { createGateway, GatewayUnreachable, toProduct } from "../src/server/gateway";
import { cachedProducts } from "../src/server/productCache";
import { fillLinkedItems, needsProducts } from "../src/server/linkedItems";

let s: ReturnType<typeof startTestServer>;
const realLog = console.log;
beforeEach(() => { console.log = () => {}; });
afterEach(() => { console.log = realLog; s?.stop(); });

const mug: Product = { sku: "MUG-1", name: "Stoneware mug", unitAmount: 1800, unitTax: 0, currency: "USD", imageUrl: null };
const tee: Product = { sku: "TEE-1", name: "Logo tee", unitAmount: 2450, unitTax: 100, currency: "USD", imageUrl: null };

const create = async (body: object) => {
  const res = await fetch(`${s.url}/api/checkouts`, json("POST", { name: "Shop", ...body }));
  return { status: res.status, data: await res.json() as any };
};
const publicView = async (id: string) => (await (await fetch(`${s.url}/api/checkouts/${id}/public`)).json()) as any;
const pay = async (id: string, body: object) => {
  const res = await fetch(`${s.url}/api/checkouts/${id}/pay`, json("POST", asShown(s.db, id, {
    attemptId: crypto.randomUUID(), paymentToken: "tok_1", name: "Ada Lovelace", email: "ada@example.com", ...body,
  })));
  return { status: res.status, data: await res.json() as any };
};

/* ---------- The gateway's list ---------- */

test("a product from the gateway becomes a price less its discount, with its tax apart", () => {
  expect(toProduct({
    product_sku: "0001", product_description: "Great Pink Skull", product_cost: "19.9900", product_currency: "USD",
    product_tax_amount: "1.00", product_discount_amount: "0.50", product_image_url: "https://secure.nmi.com/img/skull.png",
  })).toEqual({ sku: "0001", name: "Great Pink Skull", unitAmount: 1949, unitTax: 100, currency: "USD", imageUrl: "https://secure.nmi.com/img/skull.png" });
  // A discount larger than the price is a free product, never a negative one. An image that is not https is dropped.
  expect(toProduct({ product_sku: "a", product_description: "b", product_cost: "1.00", product_discount_amount: "5", product_image_url: "javascript:x" }))
    .toMatchObject({ unitAmount: 0, unitTax: 0, imageUrl: null });
  expect(toProduct({ product_sku: "", product_description: "b" })).toBeNull();
  expect(toProduct("nope")).toBeNull();
});

test("the product list is asked for with the key in a header, and anything but a list is the gateway being unreachable", async () => {
  const seen: { url: string; auth: string | null }[] = [];
  const answer = (body: unknown, status = 200) => (async (url: string, init?: RequestInit) => {
    seen.push({ url, auth: new Headers(init?.headers).get("authorization") });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;

  const ok = await createGateway(answer({ products: [{ product_sku: "0001", product_description: "Skull", product_cost: "5.00" }, { nope: 1 }] })).listProducts("key-1");
  expect(ok).toEqual([{ sku: "0001", name: "Skull", unitAmount: 500, unitTax: 0, currency: "USD", imageUrl: null }]);
  expect(seen[0]).toEqual({ url: "https://secure.nmi.com/api/v5/products", auth: "key-1" });

  await expect(createGateway(answer({ error: "no" }, 401)).listProducts("k")).rejects.toBeInstanceOf(GatewayUnreachable);
  await expect(createGateway(answer({ something: "else" })).listProducts("k")).rejects.toBeInstanceOf(GatewayUnreachable);
});

test("the list is remembered for a minute, and the last one is used when the gateway cannot be asked", async () => {
  let at = 0;
  let calls = 0;
  let down = false;
  const lookup = cachedProducts(async () => { calls++; if (down) throw new GatewayUnreachable("down"); return [mug]; }, () => at);

  expect(await Promise.all([lookup("a", "k"), lookup("a", "k")])).toEqual([[mug], [mug]]);
  expect(calls).toBe(1);
  at = 59_000;
  await lookup("a", "k");
  expect(calls).toBe(1);
  at = 61_000;
  down = true;
  expect(await lookup("a", "k")).toEqual([mug]);
  expect(calls).toBe(2);
  // Another account has never been read, so there is nothing to fall back on.
  expect(await lookup("b", "k")).toBeNull();
});

/* ---------- Linked items ---------- */

test("a linked item takes the product's current name, price and tax, and an unknown one keeps its copy", () => {
  const charge = {
    type: "items" as const, tax: 50, shipping: 0,
    items: [
      { name: "Old mug", unitAmount: 1500, quantity: 2, sku: "MUG-1" },
      { name: "Tee", unitAmount: 2450, quantity: 1, sku: "TEE-1" },
      { name: "Gone", unitAmount: 700, quantity: 1, sku: "GONE", unitTax: 10 },
      { name: "Gift wrap", unitAmount: 300, quantity: 1 },
    ],
  };
  const linked = linkItems(charge, [mug, tee, { ...mug, sku: "GONE", currency: "EUR" }]);
  expect(linked.items).toEqual([
    { name: "Stoneware mug", unitAmount: 1800, quantity: 2, sku: "MUG-1" },
    { name: "Logo tee", unitAmount: 2450, quantity: 1, sku: "TEE-1", unitTax: 100 },
    { name: "Gone", unitAmount: 700, quantity: 1, sku: "GONE", unitTax: 10 },
    { name: "Gift wrap", unitAmount: 300, quantity: 1 },
  ]);
  // Typed tax, plus each linked product's own.
  expect(computeTotals(linked)).toMatchObject({ subtotal: 3600 + 2450 + 700 + 300, tax: 50 + 100 + 10, total: 7050 + 160 });
  // Nothing to go on, or nothing to change: the very same charge.
  expect(linkItems(charge, null)).toBe(charge);
  expect(linkItems(linked, [mug, tee])).toBe(linked);
});

test("the schema counts a linked product's tax toward the total", () => {
  const r = parseConfig({ name: "x", charge: { type: "items", items: [{ ...itemFor({ ...tee, unitAmount: 0 }) }] } });
  expect(r.ok).toBe(true);
  const none = parseConfig({ name: "x", charge: { type: "items", items: [{ name: "Free", unitAmount: 0, quantity: 1, sku: "F" }] } });
  expect(none.ok).toBe(false);
});

test("an item sent with only its SKU is completed, and one sent whole is left alone", () => {
  const raw = { name: "x", charge: { type: "items", items: [{ sku: "TEE-1", quantity: 3 }, { sku: "MUG-1" }, { name: "Mine", unitAmount: 5, quantity: 1, sku: "MUG-1" }] } };
  expect(needsProducts(raw)).toBe(true);
  expect(needsProducts({ charge: { type: "items", items: [{ name: "a", unitAmount: 1, quantity: 1, sku: "MUG-1" }] } })).toBe(false);
  expect(needsProducts({ charge: { type: "fixed", amount: 1 } })).toBe(false);
  const filled = fillLinkedItems(raw, [mug, tee]);
  expect(filled.ok && (filled.value as any).charge.items).toEqual([
    { name: "Logo tee", unitAmount: 2450, quantity: 3, sku: "TEE-1", unitTax: 100 },
    { name: "Stoneware mug", unitAmount: 1800, quantity: 1, sku: "MUG-1" },
    { name: "Mine", unitAmount: 5, quantity: 1, sku: "MUG-1" },
  ]);
});

/* ---------- Through the server ---------- */

test("the builder is given the account's products, and told when there are none to give", async () => {
  s = startTestServer();
  const res = await fetch(`${s.url}/api/products?mode=test`);
  const body = await res.json() as any;
  expect(body.available).toBe(true);
  expect(body.products.map((p: Product) => p.sku)).toEqual(["MUG-1", "TEE-1", "EUR-1"]);
  // No keys for live on this server.
  expect(await (await fetch(`${s.url}/api/products?mode=live`)).json()).toEqual({ available: false, products: [] });
  expect((await fetch(`${s.url}/api/products`)).status).toBe(400);
});

test("a checkout can be created from SKUs alone, and a bad SKU is refused by name", async () => {
  s = startTestServer();
  const made = await create({ charge: { type: "items", items: [{ sku: "TEE-1", quantity: 2 }, { name: "Gift wrap", unitAmount: 300, quantity: 1 }] } });
  expect(made.status).toBe(201);
  expect(made.data.config.charge.items).toEqual([
    { name: "Logo tee", unitAmount: 2450, quantity: 2, sku: "TEE-1", unitTax: 100 },
    { name: "Gift wrap", unitAmount: 300, quantity: 1 },
  ]);

  const bad = await create({ charge: { type: "items", items: [{ sku: "NOPE", quantity: 1 }, { sku: "EUR-1", quantity: 1 }] } });
  expect(bad.status).toBe(422);
  expect(bad.data.errors).toEqual([
    { field: "charge.items.0.sku", message: "No product in Product Manager has this SKU" },
    { field: "charge.items.1.sku", message: "This product is not priced in US dollars" },
  ]);

  s.gateway.productsDown = true;
  const calls = s.gateway.productCalls;
  // A request that sends its items whole never asks Product Manager at all.
  expect((await create({ charge: { type: "items", items: [{ name: "Tee", unitAmount: 2450, quantity: 1, sku: "TEE-1" }] } })).status).toBe(201);
  expect(s.gateway.productCalls).toBe(calls);
});

test("with Product Manager unreachable and never read, a SKU-only request is turned away and nothing is made", async () => {
  s = startTestServer();
  s.gateway.productsDown = true;
  const r = await create({ charge: { type: "items", items: [{ sku: "TEE-1", quantity: 1 }] } });
  expect(r.status).toBe(502);
  expect(s.db.listCheckouts()).toHaveLength(0);
});

test("a price change in Product Manager reaches the page and the charge, and a page showing the old price is told to reload", async () => {
  let at = 0;
  s = startTestServer({ now: () => at });
  const { data } = await create({ charge: { type: "items", items: [{ sku: "TEE-1", quantity: 2 }], shipping: 500 } });
  expect((await publicView(data.id)).charge.items[0]).toMatchObject({ name: "Logo tee", unitAmount: 2450 });

  s.gateway.products = [{ ...tee, name: "Logo tee, 2026", unitAmount: 3000, unitTax: 0 }];
  at = 61_000;
  const view = await publicView(data.id);
  expect(view.charge.items[0]).toEqual({ name: "Logo tee, 2026", unitAmount: 3000, quantity: 2, sku: "TEE-1" });

  // A page still showing 2 x 24.50 + 2.00 tax + 5.00 is charged nothing.
  const stale = await pay(data.id, { expectedTotal: 5600 });
  expect(stale.status).toBe(409);
  expect(stale.data.status).toBe("checkout_changed");
  expect(s.calls).toHaveLength(0);

  const paid = await pay(data.id, { expectedTotal: 6500 });
  expect(paid.data.status).toBe("paid");
  expect(s.calls[0]).toMatchObject({ amount: "65.00", shipping: "5.00" });
  expect("tax" in s.calls[0]!).toBe(false);
});

test("a linked product's tax is charged and sent as tax", async () => {
  s = startTestServer();
  const { data } = await create({ charge: { type: "items", items: [{ sku: "TEE-1", quantity: 2 }], tax: 50 } });
  const paid = await pay(data.id, {});
  expect(paid.data.status).toBe("paid");
  expect(s.calls[0]).toMatchObject({ amount: "51.50", tax: "2.50" });
});

test("when Product Manager cannot be asked, the page and the charge use the copy the items were saved with", async () => {
  s = startTestServer();
  s.gateway.productsDown = true;
  const { data } = await create({ charge: { type: "items", items: [{ name: "Logo tee", unitAmount: 2450, quantity: 1, sku: "TEE-1", unitTax: 100 }] } });
  expect((await publicView(data.id)).charge.items[0]).toMatchObject({ unitAmount: 2450, unitTax: 100 });
  const paid = await pay(data.id, {});
  expect(paid.data.status).toBe("paid");
  expect(s.calls[0]).toMatchObject({ amount: "25.50", tax: "1.00" });
});

test("a checkout with no linked items never asks for products", async () => {
  s = startTestServer();
  const { data } = await create({ charge: { type: "items", items: [{ name: "Mug", unitAmount: 1200, quantity: 1 }] } });
  await publicView(data.id);
  await pay(data.id, {});
  expect(s.gateway.productCalls).toBe(0);
});
