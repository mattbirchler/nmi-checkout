import { test, expect, afterEach, beforeEach, spyOn } from "bun:test";
import { asShown, startTestServer, stubGateway, stubSurcharge, json, STUB_KEYS, STUB_LIVE_KEYS } from "./helpers";
import { serverError } from "../src/server/app";
import { GatewayUnreachable } from "../src/server/gateway";
import { createRateLimiter } from "../src/server/rateLimit";

let s: ReturnType<typeof startTestServer>;
let now: number;
let from: string | null;
const realLog = console.log;
beforeEach(() => { console.log = () => {}; now = Date.now(); from = "127.0.0.1"; });
afterEach(() => { console.log = realLog; s?.stop(); });

const TOO_MANY = "Too many attempts. Wait a minute and try again.";
const ADDRESS = { address1: "1 Market St", city: "San Francisco", state: "CA", zip: "94105", country: "US" };
const fixed = { name: "Invoice", charge: { type: "fixed", amount: 2500 } };
const bothModes = (mode: "test" | "live") => (mode === "live" ? STUB_LIVE_KEYS : STUB_KEYS);
const surchargeOn = { ...fixed, mode: "live", fields: { billingAddress: "required" }, surcharge: { enabled: true } };
const start = (overrides: Parameters<typeof startTestServer>[0] = {}) => {
  s = startTestServer({ now: () => now, clientAddress: () => from, ...overrides });
};
async function create(config: object = fixed): Promise<string> {
  const res = await fetch(`${s.url}/api/checkouts`, json("POST", config));
  expect(res.status).toBe(201);
  return (await res.json() as any).id;
}
const body = (extra: object = {}) => ({
  attemptId: crypto.randomUUID(), paymentToken: "tok_1", name: "Ada Lovelace", email: "ada@example.com",
  card: { brand: "visa", last4: "1111" }, ...extra,
});
const pay = async (id: string, b: object, headers: Record<string, string> = {}) => {
  const init = json("POST", asShown(s.db, id, b));
  const res = await fetch(`${s.url}/api/checkouts/${id}/pay`, { ...init, headers: { ...init.headers as object, ...headers } });
  return { status: res.status, data: await res.json() as any };
};
const quote = (id: string) => fetch(`${s.url}/api/checkouts/${id}/surcharge-quote`, json("POST", { card: "new", bin: "45463411", billing: ADDRESS }));
async function captureErrors<T>(fn: () => Promise<T>): Promise<{ value: T; logs: string[] }> {
  const logs: string[] = [];
  const spy = spyOn(console, "error").mockImplementation((...a: unknown[]) => { logs.push(a.join(" ")); });
  try { return { value: await fn(), logs }; } finally { spy.mockRestore(); }
}

// ---- B2: rate limits ------------------------------------------------------------------------------------------

test("pay: ten attempts a minute per checkout and address, then 429 with nothing charged or stored", async () => {
  start();
  const id = await create();
  for (let i = 0; i < 10; i++) expect((await pay(id, body())).status).toBe(200);
  expect(s.calls).toHaveLength(10);

  const eleventh = body();
  const refused = await pay(id, eleventh);
  expect(refused.status).toBe(429);
  expect(refused.data).toEqual({ status: "error", code: "rate_limited", message: TOO_MANY });
  expect(s.calls).toHaveLength(10);
  expect(s.db.getPaymentByAttempt(eleventh.attemptId)).toBeNull();

  // A minute on, the same attempt id goes through: the refusal did not use it up.
  now += 60_000;
  const later = await pay(id, eleventh);
  expect(later.status).toBe(200);
  expect(s.calls).toHaveLength(11);
});

test("pay: the limit is per checkout and per address", async () => {
  start();
  const a = await create();
  const b = await create();
  for (let i = 0; i < 10; i++) await pay(a, body());
  expect((await pay(a, body())).status).toBe(429);
  expect((await pay(b, body())).status).toBe(200);
  from = "192.168.1.20";
  expect((await pay(a, body())).status).toBe(200);
  // The forwarded header is not the address that is counted.
  from = "127.0.0.1";
  expect((await pay(a, body(), { "x-forwarded-for": "203.0.113.50" })).status).toBe(429);
});

test("pay: a refused request is answered before its body is read", async () => {
  start();
  const id = await create();
  for (let i = 0; i < 10; i++) await pay(id, body());
  const res = await fetch(`${s.url}/api/checkouts/${id}/pay`, { method: "POST", body: "not json" });
  expect(res.status).toBe(429);
});

test("surcharge quote: thirty a minute per checkout and address, then 429 without asking the gateway", async () => {
  const surcharge = stubSurcharge();
  start({ keysFor: bothModes, surcharge });
  const id = await create(surchargeOn);
  for (let i = 0; i < 30; i++) expect((await quote(id)).status).toBe(200);
  expect(surcharge.quoteCalls).toHaveLength(30);
  const refused = await quote(id);
  expect(refused.status).toBe(429);
  expect(await refused.json()).toEqual({ status: "error", message: TOO_MANY });
  expect(surcharge.quoteCalls).toHaveLength(30);
  // Quotes and payments are counted apart.
  expect((await pay(id, body({ billing: ADDRESS, bin: "45463411", surcharge: 75 }))).status).toBe(200);
  now += 60_000;
  expect((await quote(id)).status).toBe(200);
});

// ---- B3: the saved card on the page ---------------------------------------------------------------------------

function countingGateway(answer?: () => Promise<any>) {
  const gateway = stubGateway();
  const lookups: string[] = [];
  const original = gateway.getVaultCustomer;
  gateway.getVaultCustomer = async (key: string, vaultId: string) => { lookups.push(vaultId); return answer ? answer() : original(key, vaultId); };
  return { gateway, lookups };
}

test("the page's saved card is looked up once a minute, however often the page loads", async () => {
  const { gateway, lookups } = countingGateway();
  start({ gateway });
  const id = await create({ ...fixed, customer: { vaultId: "vault_ok" } });
  for (let i = 0; i < 5; i++) {
    const pub = await (await fetch(`${s.url}/api/checkouts/${id}/public`)).json() as any;
    expect(pub.savedCard).toEqual({ brand: "visa", last4: "1111", exp: "1029" });
  }
  expect(lookups).toHaveLength(1);
  now += 60_000;
  await fetch(`${s.url}/api/checkouts/${id}/public`);
  expect(lookups).toHaveLength(2);
});

test("the saved card quote uses the remembered card too, and the builder's own route always asks", async () => {
  const { gateway, lookups } = countingGateway();
  start({ gateway, keysFor: bothModes, surcharge: stubSurcharge() });
  const id = await create({ ...surchargeOn, customer: { vaultId: "vault_ok" } });
  await fetch(`${s.url}/api/checkouts/${id}/public`);
  for (let i = 0; i < 3; i++) {
    const res = await fetch(`${s.url}/api/checkouts/${id}/surcharge-quote`, json("POST", { card: "saved", billing: ADDRESS }));
    expect(await res.json()).toMatchObject({ surcharge: 75 });
  }
  expect(lookups).toHaveLength(1);
  await fetch(`${s.url}/api/checkouts/${id}/saved-card`);
  await fetch(`${s.url}/api/checkouts/${id}/saved-card`);
  expect(lookups).toHaveLength(3);
});

test("a slow vault lookup does not hold the page: it loads without a saved card after the limit", async () => {
  const { gateway, lookups } = countingGateway(() => new Promise(() => {}));
  start({ gateway, savedCardLimitMs: 40 });
  const id = await create({ ...fixed, customer: { vaultId: "vault_ok" } });
  const started = Date.now();
  const res = await fetch(`${s.url}/api/checkouts/${id}/public`);
  expect(res.status).toBe(200);
  expect((await res.json() as any).savedCard).toBeNull();
  expect(Date.now() - started).toBeLessThan(1_000);
  expect(lookups).toHaveLength(1);
});

test("a vault lookup that fails loads the page without a saved card, and logs no key or vault id", async () => {
  const { gateway } = countingGateway(async () => { throw new GatewayUnreachable(`down for ${STUB_KEYS.securityKey}`); });
  start({ gateway });
  const id = await create({ ...fixed, customer: { vaultId: "vault_ok" } });
  const { value: res, logs } = await captureErrors(() => fetch(`${s.url}/api/checkouts/${id}/public`));
  expect(res.status).toBe(200);
  expect((await res.json() as any).savedCard).toBeNull();
  expect(logs).toHaveLength(1);
  expect(logs[0]).toContain(id);
  for (const secret of [STUB_KEYS.securityKey, "vault_ok"]) expect(logs[0]).not.toContain(secret);
});

// ---- B4: the saved card at payment ----------------------------------------------------------------------------

test("a saved card that cannot be reached at payment is a retryable error, with nothing charged or stored", async () => {
  const { gateway } = countingGateway(async () => { throw new GatewayUnreachable(`down for ${STUB_KEYS.securityKey}`); });
  start({ gateway });
  const id = await create({ ...fixed, customer: { vaultId: "vault_ok" } });
  const b = { attemptId: crypto.randomUUID(), useSavedCard: true, name: "Ada Lovelace", email: "ada@example.com" };
  const { value: r, logs } = await captureErrors(() => pay(id, b));
  expect(r.status).toBe(503);
  expect(r.data).toEqual({ status: "error", message: "We couldn't reach your saved card. Try again, or use a different card." });
  expect(gateway.calls).toHaveLength(0);
  expect(s.db.getPaymentByAttempt(b.attemptId)).toBeNull();
  expect(logs).toHaveLength(1);
  for (const secret of [STUB_KEYS.securityKey, "vault_ok"]) expect(logs[0]).not.toContain(secret);
});

test("a saved card the vault no longer has is still asked for card details", async () => {
  start();
  const id = await create({ ...fixed, customer: { vaultId: "vault_deleted" } });
  const r = await pay(id, { attemptId: crypto.randomUUID(), useSavedCard: true, name: "Ada", email: "ada@example.com" });
  expect(r.status).toBe(422);
  expect(r.data.errors).toEqual([{ field: "payment", message: "Enter your card details" }]);
});

// ---- B5: the customer's address -------------------------------------------------------------------------------

test("the gateway is sent the address the request came from, not one the browser names", async () => {
  start();
  const id = await create();
  from = "192.168.1.20";
  await pay(id, body(), { "x-forwarded-for": "8.8.8.8" });
  expect(s.calls[0]!.ipaddress).toBe("192.168.1.20");
  from = "::ffff:10.0.0.7";
  await pay(id, body());
  expect(s.calls[1]!.ipaddress).toBe("10.0.0.7");
});

test("behind a proxy on this machine the forwarded address is used, and this machine's own is not sent", async () => {
  start();
  const id = await create();
  await pay(id, body(), { "x-forwarded-for": "203.0.113.9, 127.0.0.1" });
  expect(s.calls[0]!.ipaddress).toBe("203.0.113.9");
  await pay(id, body());
  expect(s.calls[1]!.ipaddress).toBe("");
});

// ---- B6: a route that throws ----------------------------------------------------------------------------------

test("a route that throws answers 500 with a plain sentence, in development mode too, and logs the error", async () => {
  for (const development of [true, false]) {
    const server = Bun.serve({
      port: 0, development, error: serverError,
      routes: { "/boom": () => { throw new Error("secret detail at /Users/someone/project/file.ts"); } },
    });
    try {
      const { value: res, logs } = await captureErrors(() => fetch(`${server.url}boom`));
      const text = await res.text();
      expect(res.status).toBe(500);
      expect(res.headers.get("content-type")).toContain("application/json");
      expect(JSON.parse(text)).toEqual({ error: "Something went wrong." });
      expect(text).not.toContain("secret detail");
      expect(text).not.toContain("/Users/");
      expect(logs).toHaveLength(1);
      expect(logs[0]).toContain("secret detail");
    } finally {
      server.stop(true);
    }
  }
});

test("the app's own server answers a throwing route the same way", async () => {
  const gateway = stubGateway();
  start({ gateway });
  const id = await create();
  s.db.getCheckout = () => { throw new Error("database is gone"); };
  const { value: res, logs } = await captureErrors(() => fetch(`${s.url}/api/checkouts/${id}/public`));
  expect(res.status).toBe(500);
  expect(await res.json()).toEqual({ error: "Something went wrong." });
  expect(logs.join("\n")).toContain("database is gone");
});

// ---- B7: a payment left pending -------------------------------------------------------------------------------

const UNKNOWN = "We couldn't confirm whether your payment went through. Please contact the merchant before trying again.";

test("a payment left pending for over two minutes is treated as unknown, and marked so", async () => {
  start();
  const id = await create();
  const b = body();
  // The row a server that stopped in the middle of a sale leaves behind.
  s.db.insertPayment({ id: "pay_stuck", checkoutId: id, attemptId: b.attemptId, amount: 2500, cardBrand: "visa", cardLast4: "1111", totals: null, snapshot: null });
  const created = Date.parse(s.db.getPayment("pay_stuck")!.createdAt);

  now = created + 120_000;
  const waiting = await pay(id, b);
  expect(waiting.status).toBe(409);
  expect(waiting.data).toEqual({ status: "in_progress", message: "This payment is already being processed." });
  expect(s.db.getPayment("pay_stuck")!.status).toBe("pending");

  now = created + 120_001;
  const { value: stale, logs } = await captureErrors(() => pay(id, b));
  expect(stale.status).toBe(502);
  expect(stale.data).toEqual({ status: "unknown", message: UNKNOWN });
  expect(s.db.getPayment("pay_stuck")!.status).toBe("unknown");
  expect(logs).toHaveLength(1);
  expect(logs[0]).toContain("pay_stuck");
  // It stays unknown, and nothing was ever sent to the gateway for it.
  expect((await pay(id, b)).data.status).toBe("unknown");
  expect(s.calls).toHaveLength(0);
});

// ---- B8: custom field values ----------------------------------------------------------------------------------

const withFields = { ...fixed, fields: { custom: [{ id: "po", label: "PO number", type: "text" }, { id: "gift", label: "Gift", type: "checkbox" }] } };

test("a value for a custom field the checkout does not have is refused", async () => {
  start();
  const id = await create(withFields);
  const r = await pay(id, body({ custom: { po: "PO-9", gift: true, color: "red" } }));
  expect(r.status).toBe(422);
  expect(r.data).toEqual({ status: "invalid", errors: [{ field: "custom", message: "This checkout has changed. Reload the page to see the latest details." }] });
  expect(s.calls).toHaveLength(0);
  expect((await pay(id, body({ custom: { po: "PO-9", gift: true } }))).status).toBe(200);
  expect(s.calls[0]).toMatchObject({ merchant_defined_field_1: "PO-9", merchant_defined_field_2: "yes" });
});

test("more custom values than a checkout can have fields are refused by the schema", async () => {
  start();
  const id = await create(withFields);
  const many = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`f${i}`, "x"]));
  const r = await pay(id, body({ custom: many }));
  expect(r.status).toBe(422);
  expect(r.data.errors).toEqual([{ field: "custom", message: "Too many custom fields" }]);
  expect(s.calls).toHaveLength(0);
});

test("requests for checkouts that do not exist are not counted, so they cannot crowd a limited checkout out", async () => {
  const limits = {
    pay: createRateLimiter({ limit: 10, windowMs: 60_000, now: () => now }),
    quote: createRateLimiter({ limit: 30, windowMs: 60_000, now: () => now }),
  };
  start({ limits });
  const id = await create({ ...fixed, charge: { type: "fixed", amount: 50 } });
  for (let i = 0; i < 10; i++) expect((await pay(id, body())).status).not.toBe(429);
  expect((await pay(id, body())).status).toBe(429);
  for (let i = 0; i < 200; i++) {
    const res = await fetch(`${s.url}/api/checkouts/nope_${i}/pay`, json("POST", body({ expectedTotal: 50 })));
    expect(res.status).toBe(404);
    const q = await fetch(`${s.url}/api/checkouts/nope_${i}/surcharge-quote`, json("POST", { card: "new", bin: "45463411", billing: ADDRESS }));
    expect(q.status).toBe(404);
  }
  expect(limits.pay.size()).toBe(1);
  expect(limits.quote.size()).toBe(0);
  expect((await pay(id, body())).status).toBe(429);
});
