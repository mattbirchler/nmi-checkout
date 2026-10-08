import { test, expect, afterEach, beforeEach } from "bun:test";
import { asShown, startTestServer, stubGateway, stubSurcharge, json, STUB_KEYS, STUB_LIVE_KEYS } from "./helpers";
import { GatewayUnreachable } from "../src/server/gateway";
import { serverSurcharge } from "../src/server/pay";
import { createSurchargeClient, type SurchargeClient, type SurchargeQuote } from "../src/server/surcharge";

let s: ReturnType<typeof startTestServer>;
// Approved sales log their transaction id. Tests that care capture it themselves.
const realLog = console.log;
beforeEach(() => { console.log = () => {}; });
afterEach(() => { console.log = realLog; s?.stop(); });

async function checkout(config: object) {
  const res = await fetch(`${s.url}/api/checkouts`, json("POST", { name: "x", ...config }));
  return (await res.json() as any).id as string;
}
async function captureErrors<T>(fn: () => Promise<T>): Promise<{ value: T; logs: string[] }> {
  const logs: string[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => { logs.push(a.join(" ")); };
  try { return { value: await fn(), logs }; } finally { console.error = orig; }
}
const attempt = () => crypto.randomUUID();
const base = (extra: object = {}) => ({
  attemptId: attempt(), paymentToken: "tok_1", name: "Ada Lovelace", email: "ada@example.com",
  card: { brand: "visa", last4: "1111" }, ...extra,
});
async function captureLogs<T>(fn: () => Promise<T>): Promise<{ value: T; logs: string[] }> {
  const logs: string[] = [];
  const orig = console.log;
  console.log = (...a: unknown[]) => { logs.push(a.join(" ")); };
  try { return { value: await fn(), logs }; } finally { console.log = orig; }
}
const patch = (id: string, body: object) => fetch(`${s.url}/api/checkouts/${id}`, json("PATCH", body));
const receiptOf = async (paymentId: string) => {
  const res = await fetch(`${s.url}/api/payments/${paymentId}/receipt`);
  return { status: res.status, data: await res.json() as any };
};
const pay = async (id: string, body: object) => {
  const res = await fetch(`${s.url}/api/checkouts/${id}/pay`, json("POST", asShown(s.db, id, body)));
  return { status: res.status, data: await res.json() as any };
};

test("fixed amount sale uses the stored amount and the token", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 2500, description: "Invoice 7" } });
  const r = await pay(id, base({ amount: 1, customAmount: 1 }));
  expect(r.status).toBe(200);
  expect(r.data.status).toBe("paid");
  expect(r.data.receiptUrl).toBe(`/c/${id}/success?payment=${r.data.paymentId}`);
  expect(s.calls).toHaveLength(1);
  expect(s.calls[0]).toMatchObject({
    type: "sale", amount: "25.00", payment_token: "tok_1",
    first_name: "Ada", last_name: "Lovelace", email: "ada@example.com", orderid: r.data.paymentId,
  });
});

test("items send tax and shipping", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "items", items: [{ name: "Mug", unitAmount: 1200, quantity: 2 }], tax: 198, shipping: 500 } });
  await pay(id, base());
  expect(s.calls[0]).toMatchObject({ amount: "30.98", tax: "1.98", shipping: "5.00" });
});

test("custom amount is validated on the server", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "custom", minimum: 500 } });
  expect((await pay(id, base({ customAmount: 499 }))).status).toBe(422);
  expect((await pay(id, base({ customAmount: 12.5 }))).status).toBe(422);
  expect((await pay(id, base())).status).toBe(422);
  expect(s.calls).toHaveLength(0);
  const ok = await pay(id, base({ customAmount: 1234 }));
  expect(ok.status).toBe(200);
  expect(s.calls[0]!.amount).toBe("12.34");
});

test("billing, shipping and custom fields map to gateway names", async () => {
  s = startTestServer();
  const id = await checkout({
    charge: { type: "fixed", amount: 100 },
    fields: { billingAddress: "required", shippingAddress: "required", phone: "optional",
      custom: [{ id: "po", label: "PO", type: "text" }, { id: "gift", label: "Gift", type: "checkbox" }] },
  });
  const addr = { address1: "1 Main St", city: "Austin", state: "TX", zip: "78701", country: "US" };
  await pay(id, base({ billing: addr, shipping: addr, custom: { po: "PO-9", gift: true } }));
  expect(s.calls[0]).toMatchObject({
    address1: "1 Main St", city: "Austin", state: "TX", zip: "78701", country: "US",
    shipping_firstname: "Ada", shipping_lastname: "Lovelace", shipping_address1: "1 Main St", shipping_zip: "78701",
    merchant_defined_field_1: "PO-9", merchant_defined_field_2: "yes",
  });
});

test("invalid submissions return field errors and never reach the gateway", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 100 } });
  const r = await pay(id, base({ email: "" }));
  expect(r.status).toBe(422);
  expect(r.data).toEqual({ status: "invalid", errors: [{ field: "email", message: "Enter your email address" }] });
  expect(s.calls).toHaveLength(0);
});

test("declines return a customer message and a new attempt can succeed", async () => {
  const gateway = stubGateway([{ status: "declined", code: "202", text: "DECLINE" }]);
  s = startTestServer({ gateway });
  const id = await checkout({ charge: { type: "fixed", amount: 100 } });
  const body = base();
  const { value: first, logs } = await captureErrors(() => pay(id, body));
  expect(first.status).toBe(402);
  expect(first.data).toEqual({ status: "declined", message: "Your card has insufficient funds. Try a different card." });
  expect(logs).toHaveLength(1);
  expect(logs[0]).toContain("declined code=202 text=DECLINE");
  const replayed = await pay(id, body);
  expect(replayed).toEqual(first);
  expect(gateway.calls).toHaveLength(1);
  expect((await pay(id, base())).status).toBe(200);
  expect(gateway.calls).toHaveLength(2);
});

test("the same attempt is charged once", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 100 } });
  const body = base();
  const [a, b] = await Promise.all([pay(id, body), pay(id, body)]);
  const c = await pay(id, body);
  expect(s.calls).toHaveLength(1);
  const paid = [a, b, c].filter((r) => r.data.status === "paid");
  expect(paid.length).toBeGreaterThanOrEqual(2);
  expect(new Set(paid.map((r) => r.data.paymentId)).size).toBe(1);
  for (const r of [a, b, c]) expect(["paid", "in_progress"]).toContain(r.data.status);
});

test("an unreachable gateway reports an unknown outcome and blocks a retry of that attempt", async () => {
  const gateway = stubGateway();
  let attempts = 0;
  gateway.transact = async () => { attempts++; throw new GatewayUnreachable("timeout"); };
  s = startTestServer({ gateway });
  const id = await checkout({ charge: { type: "fixed", amount: 100 } });
  const body = base();
  const { value: r, logs } = await captureErrors(() => pay(id, body));
  expect(logs).toHaveLength(1);
  expect(logs[0]).toContain("gateway unreachable: timeout");
  expect(r.status).toBe(502);
  expect(r.data.status).toBe("unknown");
  expect(r.data.message).toBe("We couldn't confirm whether your payment went through. Please contact the merchant before trying again.");
  expect((await pay(id, body)).data.status).toBe("unknown");
  expect(attempts).toBe(1);
});

test("save card adds to the vault with stored credential fields", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 100 }, customer: { offerSave: true } });
  const logs: string[] = [];
  const origLog = console.log;
  console.log = (...a: unknown[]) => { logs.push(a.join(" ")); };
  let r;
  try { r = await pay(id, base({ saveCard: true })); } finally { console.log = origLog; }
  expect(s.calls[0]).toMatchObject({ customer_vault: "add_customer", stored_credential_indicator: "stored", initiated_by: "customer" });
  const vaultId = s.calls[0]!.customer_vault_id;
  expect(vaultId).toMatch(/^cv_[A-Za-z0-9]{16}$/);
  expect(s.db.getPayment(r.data.paymentId)!.customerVaultId).toBe(vaultId!);
  expect(JSON.stringify(r.data)).not.toContain(vaultId!);
  const receiptText = await (await fetch(`${s.url}/api/payments/${r.data.paymentId}/receipt`)).text();
  expect(receiptText).not.toContain(vaultId!);
  expect(logs).toContain(`[pay] ${r.data.paymentId} saved card to vault ${vaultId}`);
});

test("save card is ignored when the merchant did not offer it", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 100 } });
  await pay(id, base({ saveCard: true }));
  expect(s.calls[0]!.customer_vault).toBeUndefined();
  expect(s.calls[0]!.customer_vault_id).toBeUndefined();
});

test("saved card sale uses the vault id and no token", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 100 }, customer: { vaultId: "vault_ok" } });
  const r = await pay(id, { attemptId: attempt(), useSavedCard: true, name: "Ada Lovelace", email: "ada@example.com" });
  expect(r.status).toBe(200);
  expect(s.calls[0]).toMatchObject({ customer_vault_id: "vault_ok", stored_credential_indicator: "used", initiated_by: "customer" });
  expect(s.calls[0]!.payment_token).toBeUndefined();
  const receipt = await (await fetch(`${s.url}/api/payments/${r.data.paymentId}/receipt`)).json() as any;
  expect(receipt.cardLast4).toBe("1111");
});

test("saved card is refused when the vault customer is gone", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 100 }, customer: { vaultId: "vault_deleted" } });
  const r = await pay(id, { attemptId: attempt(), useSavedCard: true, name: "Ada", email: "ada@example.com" });
  expect(r.status).toBe(422);
  expect(s.calls).toHaveLength(0);
});

test("subscription charges today, then creates the subscription from that sale", async () => {
  const gateway = stubGateway([{ transactionId: "555" }, { subscriptionId: "sub_9" }]);
  s = startTestServer({ gateway });
  const id = await checkout({ charge: { type: "subscription", amount: 1900, interval: "month", payments: 12 } });
  const r = await pay(id, base());
  expect(r.status).toBe(200);
  expect(gateway.calls).toHaveLength(2);
  expect(gateway.calls[0]).toMatchObject({ type: "sale", amount: "19.00", stored_credential_indicator: "stored" });
  expect(gateway.calls[1]).toMatchObject({
    recurring: "add_subscription", source_transaction_id: "555",
    plan_payments: "11", plan_amount: "19.00", month_frequency: "1",
  });
  expect(gateway.calls[1]!.start_date).toMatch(/^\d{8}$/);
  expect(gateway.calls[1]!.type).toBeUndefined();
  const receipt = await (await fetch(`${s.url}/api/payments/${r.data.paymentId}/receipt`)).json() as any;
  expect(receipt.subscription).toMatchObject({ interval: "month", setupFailed: false });
  expect(receipt.subscription.nextBillingDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});

test("the subscription call leaves out email when that field is off", async () => {
  const gateway = stubGateway([{ transactionId: "556" }, { subscriptionId: "sub_1" }]);
  s = startTestServer({ gateway });
  const id = await checkout({ fields: { email: "off" }, charge: { type: "subscription", amount: 1900, interval: "month" } });
  const r = await pay(id, base());
  expect(r.data.status).toBe("paid");
  expect(gateway.calls).toHaveLength(2);
  expect(gateway.calls[0]).not.toHaveProperty("email");
  expect(gateway.calls[1]).toMatchObject({ recurring: "add_subscription" });
  expect(gateway.calls[1]).not.toHaveProperty("email");
});

test("a single-payment subscription makes no subscription call", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "subscription", amount: 1900, interval: "year", payments: 1 } });
  const r = await pay(id, base());
  expect(s.calls).toHaveLength(1);
  // It is one sale and nothing more: no schedule, so the card is not kept for later and the receipt names no next payment.
  expect(s.calls[0]).toMatchObject({ type: "sale", amount: "19.00" });
  expect(s.calls[0]).not.toHaveProperty("stored_credential_indicator");
  expect(s.calls.some((c) => c.recurring === "add_subscription")).toBe(false);
  const receipt = await receiptOf(r.data.paymentId);
  expect(receipt.data.subscription).toBeNull();
  expect(s.db.getPayment(r.data.paymentId)!.nextBillingDate).toBeNull();
});

test("a subscription with two payments charges today and schedules the one that is left", async () => {
  const gateway = stubGateway([{ transactionId: "555" }, { subscriptionId: "sub_2" }]);
  s = startTestServer({ gateway });
  const id = await checkout({ charge: { type: "subscription", amount: 1900, interval: "month", payments: 2 } });
  const r = await pay(id, base());
  expect(gateway.calls).toHaveLength(2);
  expect(gateway.calls[0]).toMatchObject({ type: "sale", stored_credential_indicator: "stored" });
  expect(gateway.calls[1]).toMatchObject({ recurring: "add_subscription", plan_payments: "1" });
  expect((await receiptOf(r.data.paymentId)).data.subscription).toMatchObject({ interval: "month" });
});

test("a failed subscription setup still reports the payment as paid", async () => {
  const gateway = stubGateway([{ transactionId: "555" }, { status: "error", text: "Plan error" }]);
  s = startTestServer({ gateway });
  const id = await checkout({ charge: { type: "subscription", amount: 1900, interval: "week" } });
  const { value: r, logs } = await captureErrors(() => pay(id, base()));
  expect(r.data.status).toBe("paid");
  expect(logs).toHaveLength(1);
  expect(logs[0]).toContain("subscription setup failed: Plan error");
  const receipt = await (await fetch(`${s.url}/api/payments/${r.data.paymentId}/receipt`)).json() as any;
  expect(receipt.subscription.setupFailed).toBe(true);
});

test("missing keys, unknown checkout and unpaid receipts", async () => {
  s = startTestServer();
  const live = await checkout({ mode: "live", charge: { type: "fixed", amount: 100 } });
  expect((await pay(live, base())).status).toBe(503);
  expect((await pay("co_missing", base())).status).toBe(404);
  expect((await fetch(`${s.url}/api/payments/pay_missing/receipt`)).status).toBe(404);
});

test("receipt has display data and no internal ids", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 2500, description: "Invoice 7" }, content: { headline: "Acme", thankYou: "Cheers" } });
  const r = await pay(id, base());
  const res = await fetch(`${s.url}/api/payments/${r.data.paymentId}/receipt`);
  const text = await res.text();
  const receipt = JSON.parse(text) as any;
  expect(receipt).toMatchObject({
    amount: 2500, cardBrand: "visa", cardLast4: "1111", transactionId: "1000",
    headline: "Acme", thankYou: "Cheers", mode: "test", subscription: null,
    lines: [{ label: "Invoice 7", amount: 2500 }],
  });
  expect(Object.keys(receipt).sort()).toEqual([
    "amount", "branding", "cardBrand", "cardLast4", "checkoutId", "headline", "lines", "manageUrl", "mode", "orderId", "paidAt",
    "paymentId", "poNumber", "shipping", "subscription", "subtotal", "surcharge", "surchargePercent", "tax", "thankYou", "transactionId",
  ]);
  expect(receipt).toMatchObject({ surcharge: 0, surchargePercent: null });
  const attemptId = s.db.getPayment(r.data.paymentId)!.attemptId;
  for (const secret of [attemptId, STUB_KEYS.securityKey, STUB_KEYS.v4Key, STUB_KEYS.tokenizationKey, "vault", "cv_"])
    expect(text).not.toContain(secret);
});

test("a receipt does not change when the checkout is edited after payment", async () => {
  s = startTestServer();
  const id = await checkout({
    charge: { type: "fixed", amount: 2500, description: "Invoice 7" },
    content: { headline: "Acme", thankYou: "Cheers" }, branding: { color: "#112233", theme: "dark" },
  });
  const r = await pay(id, base());
  const before = await receiptOf(r.data.paymentId);
  expect(before.status).toBe(200);
  expect(before.data.checkoutId).toBe(id);
  const edited = await patch(id, {
    charge: { amount: 9900, description: "Something else" },
    content: { headline: "Renamed", thankYou: "Changed" }, branding: { color: "#FF0000", theme: "light" },
  });
  expect(edited.status).toBe(200);
  const after = await receiptOf(r.data.paymentId);
  expect(after.data).toEqual(before.data);
  expect(after.data).toMatchObject({
    amount: 2500, subtotal: 2500, tax: 0, shipping: 0, headline: "Acme", thankYou: "Cheers",
    lines: [{ label: "Invoice 7", amount: 2500 }],
  });
  expect(after.data.branding).toMatchObject({ color: "#112233", theme: "dark" });
});

test("a custom amount receipt survives a raised minimum", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "custom", minimum: 500, description: "Gift" } });
  const r = await pay(id, base({ customAmount: 700 }));
  const before = await receiptOf(r.data.paymentId);
  expect((await patch(id, { charge: { minimum: 5000 } })).status).toBe(200);
  const after = await receiptOf(r.data.paymentId);
  expect(after.status).toBe(200);
  expect(after.data).toEqual(before.data);
  expect(after.data.lines).toEqual([{ label: "Gift", amount: 700 }]);
});

test("a subscription receipt keeps the interval it was sold with", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "subscription", amount: 1900, interval: "month" } });
  const r = await pay(id, base());
  await patch(id, { charge: { interval: "year", amount: 5000 } });
  const receipt = (await receiptOf(r.data.paymentId)).data;
  expect(receipt.amount).toBe(1900);
  expect(receipt.subscription.interval).toBe("month");
});

test("an items receipt reports subtotal, tax and shipping separately", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "items", items: [{ name: "Mug", unitAmount: 1200, quantity: 2 }], tax: 198, shipping: 500 } });
  const r = await pay(id, base());
  const receipt = (await receiptOf(r.data.paymentId)).data;
  expect(receipt).toMatchObject({
    amount: 3098, subtotal: 2400, tax: 198, shipping: 500,
    lines: [{ label: "Mug", detail: "Qty 2", amount: 2400 }],
  });
});

test("a paid payment stored without a snapshot still has a receipt", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "custom", minimum: 500 }, content: { headline: "Acme" } });
  s.db.insertPayment({ id: "pay_old", checkoutId: id, attemptId: "old-attempt", amount: 700, cardBrand: "visa", cardLast4: "1111", totals: null, snapshot: null });
  s.db.updatePayment("pay_old", { status: "paid" });
  await patch(id, { charge: { minimum: 5000 } });
  const receipt = await receiptOf("pay_old");
  expect(receipt.status).toBe(200);
  expect(receipt.data).toMatchObject({ amount: 700, subtotal: 700, tax: 0, shipping: 0, lines: [], headline: "Acme" });
});

test("an attempt id that belongs to another checkout is refused without a charge", async () => {
  s = startTestServer();
  const first = await checkout({ charge: { type: "fixed", amount: 100 } });
  const second = await checkout({ charge: { type: "fixed", amount: 200 } });
  const body = base();
  expect((await pay(first, body)).status).toBe(200);
  const r = await pay(second, body);
  expect(r.status).toBe(409);
  expect(r.data).toEqual({ status: "in_progress", message: "This payment is already being processed." });
  expect(s.calls).toHaveLength(1);
});

test("an unexpected failure during the charge is recorded as unknown, never left pending", async () => {
  const gateway = stubGateway();
  let attempts = 0;
  gateway.transact = async () => { attempts++; throw new Error("boom"); };
  s = startTestServer({ gateway });
  const id = await checkout({ charge: { type: "fixed", amount: 100 } });
  const body = base();
  const { value: r, logs } = await captureErrors(() => pay(id, body));
  expect(r.status).toBe(502);
  expect(r.data.status).toBe("unknown");
  expect(logs).toHaveLength(1);
  expect(logs[0]).toContain("boom");
  expect(s.db.getPaymentByAttempt(body.attemptId)!.status).toBe("unknown");
  expect((await pay(id, body)).data.status).toBe("unknown");
  expect(attempts).toBe(1);
});

test("a failure after an approved sale is unknown and the transaction id is already logged", async () => {
  const gateway = stubGateway([{ transactionId: "777" }]);
  s = startTestServer({ gateway });
  const id = await checkout({ charge: { type: "fixed", amount: 100 } });
  const update = s.db.updatePayment;
  s.db.updatePayment = (pid, p) => { if (p.status === "paid") throw new Error("disk full"); update(pid, p); };
  const body = base();
  const { value, logs } = await captureLogs(() => captureErrors(() => pay(id, body)));
  expect(value.value.status).toBe(502);
  expect(value.value.data.status).toBe("unknown");
  expect(value.logs[0]).toContain("disk full");
  expect(logs.some((l) => l.includes("approved") && l.includes("777"))).toBe(true);
  const row = s.db.getPaymentByAttempt(body.attemptId)!;
  expect(row.status).toBe("unknown");
  expect(row.transactionId).toBe("777");
});

test("replaying a failed attempt returns the status it first had", async () => {
  const gateway = stubGateway([{ status: "error", code: "300", text: "Bad request" }]);
  s = startTestServer({ gateway });
  const id = await checkout({ charge: { type: "fixed", amount: 100 } });
  const body = base();
  const { value: first } = await captureErrors(() => pay(id, body));
  expect(first.status).toBe(402);
  expect(first.data.status).toBe("error");
  expect(await pay(id, body)).toEqual(first);
  expect(gateway.calls).toHaveLength(1);
});

test("an unknown outcome logs the vault id generated for the attempt", async () => {
  const gateway = stubGateway();
  let sent: Record<string, string> = {};
  gateway.transact = async (_k, params) => { sent = params; throw new GatewayUnreachable("timeout"); };
  s = startTestServer({ gateway });
  const id = await checkout({ charge: { type: "fixed", amount: 100 }, customer: { offerSave: true } });
  const { logs } = await captureErrors(() => pay(id, base({ saveCard: true })));
  expect(sent.customer_vault_id).toMatch(/^cv_/);
  expect(logs).toHaveLength(1);
  expect(logs[0]).toContain("gateway unreachable: timeout");
  expect(logs[0]).toContain(sent.customer_vault_id!);
});

test("fields the merchant switched off are not sent to the gateway", async () => {
  s = startTestServer();
  const off = await checkout({ charge: { type: "fixed", amount: 100 }, fields: { email: "off" } });
  await pay(off, base({ email: "ada@example.com", phone: "555 123 4567", company: "Analytical Engines" }));
  expect(s.calls[0]!.email).toBeUndefined();
  expect(s.calls[0]!.phone).toBeUndefined();
  expect(s.calls[0]!.company).toBeUndefined();
  const on = await checkout({ charge: { type: "fixed", amount: 100 }, fields: { phone: "optional", company: "required" } });
  await pay(on, base({ phone: "555 123 4567", company: "Analytical Engines" }));
  expect(s.calls[1]).toMatchObject({ email: "ada@example.com", phone: "555 123 4567", company: "Analytical Engines" });
});

test("a receipt outlives its checkout: pay, delete the checkout, the receipt is still there", async () => {
  s = startTestServer();
  const id = await checkout({
    charge: { type: "items", items: [{ name: "Mug", unitAmount: 1200, quantity: 2 }], tax: 198, shipping: 500 },
    content: { headline: "Fernwood Goods", thankYou: "Thanks for your order." },
    branding: { color: "#1F4D3A" },
  });
  const paid = await pay(id, base());
  expect(paid.data.status).toBe("paid");

  expect((await fetch(`${s.url}/api/checkouts/${id}`, { method: "DELETE" })).status).toBe(204);
  expect((await fetch(`${s.url}/api/checkouts/${id}`)).status).toBe(404);

  const receipt = await receiptOf(paid.data.paymentId);
  expect(receipt.status).toBe(200);
  expect(receipt.data).toMatchObject({
    checkoutId: id, amount: 3098, headline: "Fernwood Goods", thankYou: "Thanks for your order.",
    subtotal: 2400, tax: 198, shipping: 500, mode: "test",
  });
  expect(receipt.data.branding.color).toBe("#1F4D3A");
  expect(receipt.data.lines).toHaveLength(1);
});

// ---- surcharging ---------------------------------------------------------------------------------------------

const CHANGED = "The total changed. Review it and confirm your payment.";
const ADDRESS = { address1: "1 Market St", city: "San Francisco", state: "CA", zip: "94105", country: "US" };
const CREDIT_BIN = "45463411";
const DEBIT_BIN = "45397850";
const bothModes = (mode: "test" | "live") => (mode === "live" ? STUB_LIVE_KEYS : STUB_KEYS);
const ALL_KEYS = [...Object.values(STUB_KEYS), ...Object.values(STUB_LIVE_KEYS)];
/** A live checkout for $25.00 with surcharging on. The stub quotes every card 3%, rounded down: 75 cents here. */
const surchargeOn = (extra: object = {}) => ({
  mode: "live", charge: { type: "fixed", amount: 2500 }, fields: { billingAddress: "required" },
  surcharge: { enabled: true }, ...extra,
});
const withCard = (extra: object = {}) => base({ billing: ADDRESS, bin: CREDIT_BIN, ...extra });
const quoteOf = (q: Partial<SurchargeQuote>): SurchargeClient["quote"] => async () =>
  ({ allowed: true, amount: 0, percent: null, reason: "merchant_cap", requestId: "req_stub", ...q });
const refused: SurchargeClient["quote"] = async () =>
  ({ allowed: false, amount: 0, percent: null, reason: "non_credit_card", requestId: "req_debit" });
const unavailable: SurchargeClient["quote"] = async () =>
  ({ allowed: false, amount: 0, percent: null, reason: "unavailable", requestId: null });
function liveServer(overrides: Partial<SurchargeClient> = {}, gateway = stubGateway()) {
  const surcharge = stubSurcharge(overrides);
  s = startTestServer({ keysFor: bothModes, surcharge, gateway });
  return surcharge;
}

test("a matching credit quote charges the base plus the surcharge and sends the surcharge to the gateway", async () => {
  const surcharge = liveServer();
  const id = await checkout(surchargeOn());
  const body = withCard({ surcharge: 75 });
  const { value: r, logs } = await captureLogs(() => pay(id, body));
  expect(r.status).toBe(200);
  expect(r.data.status).toBe("paid");
  expect(s.calls).toHaveLength(1);
  expect(s.calls[0]).toMatchObject({ type: "sale", amount: "25.75", surcharge: "0.75", payment_token: "tok_1" });
  expect(surcharge.quoteCalls).toEqual([{
    v4Key: STUB_LIVE_KEYS.v4Key,
    input: { amount: 2500, bin: CREDIT_BIN, address: { street: "1 Market St", city: "San Francisco", state: "CA", zip: "94105" } },
  }]);
  expect(s.db.getPayment(r.data.paymentId)).toMatchObject({ status: "paid", amount: 2575, surcharge: 75, surchargeRequestId: "req_stub" });
  const surchargeLogs = logs.filter((l) => l.includes("surcharge"));
  expect(surchargeLogs).toEqual([`[pay] ${r.data.paymentId} surcharge 75 cents (3%) eligibility request req_stub`]);
  for (const line of logs) for (const secret of [...ALL_KEYS, CREDIT_BIN]) expect(line).not.toContain(secret);
});

test("a surcharged receipt adds up, and neither it nor the pay response carries the eligibility request id", async () => {
  liveServer();
  const id = await checkout(surchargeOn({
    charge: { type: "items", items: [{ name: "Mug", unitAmount: 1200, quantity: 2 }], tax: 198, shipping: 500 },
  }));
  // The surcharge is on the whole total: 3% of 3098 is 92.94, so 92 cents.
  const res = await fetch(`${s.url}/api/checkouts/${id}/pay`, json("POST", asShown(s.db, id, withCard({ surcharge: 92 }))));
  const payText = await res.text();
  expect(res.status).toBe(200);
  const paymentId = JSON.parse(payText).paymentId as string;
  expect(s.calls[0]).toMatchObject({ amount: "31.90", surcharge: "0.92", tax: "1.98", shipping: "5.00" });
  const receiptText = await (await fetch(`${s.url}/api/payments/${paymentId}/receipt`)).text();
  const receipt = JSON.parse(receiptText);
  expect(receipt).toMatchObject({ amount: 3190, subtotal: 2400, tax: 198, shipping: 500, surcharge: 92, surchargePercent: 3 });
  expect(receipt.subtotal + receipt.tax + receipt.shipping + receipt.surcharge).toBe(receipt.amount);
  for (const secret of ["req_stub", CREDIT_BIN, ...ALL_KEYS]) {
    expect(payText).not.toContain(secret);
    expect(receiptText).not.toContain(secret);
  }
});

test("a debit quote with a displayed surcharge of zero charges the base and sends no surcharge", async () => {
  const surcharge = liveServer({ quote: refused });
  const id = await checkout(surchargeOn());
  const r = await pay(id, withCard({ bin: DEBIT_BIN }));
  expect(r.status).toBe(200);
  expect(surcharge.quoteCalls).toHaveLength(1);
  expect(s.calls[0]!.amount).toBe("25.00");
  expect(s.calls[0]).not.toHaveProperty("surcharge");
  expect(s.db.getPayment(r.data.paymentId)).toMatchObject({ amount: 2500, surcharge: 0, surchargeRequestId: "req_debit" });
  expect((await receiptOf(r.data.paymentId)).data).toMatchObject({ amount: 2500, surcharge: 0, surchargePercent: null });
});

test("a surcharge that differs from the server's is not charged: 409, no gateway call, no row", async () => {
  liveServer();
  const id = await checkout(surchargeOn());
  // Too low (including a browser that claims no surcharge on a credit card) and too high.
  for (const shown of [0, undefined, 74, 76, 62]) {
    const body = withCard(shown === undefined ? {} : { surcharge: shown });
    const r = await pay(id, body);
    expect(r.status).toBe(409);
    expect(r.data).toEqual({ status: "surcharge_changed", surcharge: 75, percent: 3, total: 2575, message: CHANGED });
    expect(s.db.getPaymentByAttempt(body.attemptId)).toBeNull();
  }
  expect(s.calls).toHaveLength(0);
});

test("a debit card shown a surcharge is told the total is the base amount", async () => {
  liveServer({ quote: refused });
  const id = await checkout(surchargeOn());
  const r = await pay(id, withCard({ bin: DEBIT_BIN, surcharge: 75 }));
  expect(r.status).toBe(409);
  expect(r.data).toEqual({ status: "surcharge_changed", surcharge: 0, percent: null, total: 2500, message: CHANGED });
  expect(s.calls).toHaveLength(0);
});

test("after a changed surcharge the same attempt can be resubmitted, and is checked again each time", async () => {
  const surcharge = liveServer();
  const id = await checkout(surchargeOn());
  const attemptId = attempt();
  const first = await pay(id, withCard({ attemptId, surcharge: 62 }));
  expect(first.status).toBe(409);
  // Replaying the stale figure is evaluated afresh, not answered from memory.
  const again = await pay(id, withCard({ attemptId, surcharge: 62 }));
  expect(again).toEqual(first);
  expect(surcharge.quoteCalls).toHaveLength(2);
  expect(s.calls).toHaveLength(0);
  const confirmed = await pay(id, withCard({ attemptId, surcharge: first.data.surcharge }));
  expect(confirmed.status).toBe(200);
  expect(s.calls).toHaveLength(1);
  expect(s.calls[0]).toMatchObject({ amount: "25.75", surcharge: "0.75" });
  expect(s.db.getPaymentByAttempt(attemptId)).toMatchObject({ status: "paid", amount: 2575, surcharge: 75 });
});

test("replaying a paid surcharged attempt returns the same receipt without quoting or charging again", async () => {
  const surcharge = liveServer();
  const id = await checkout(surchargeOn());
  const body = withCard({ surcharge: 75 });
  const first = await pay(id, body);
  const receipt = await receiptOf(first.data.paymentId);
  // Even with a figure that would no longer match.
  for (const again of [body, { ...body, surcharge: 0 }]) expect(await pay(id, again)).toEqual(first);
  expect(await receiptOf(first.data.paymentId)).toEqual(receipt);
  expect(s.calls).toHaveLength(1);
  expect(surcharge.quoteCalls).toHaveLength(1);
});

test("a surcharge check that fails means no surcharge, and never a failed payment", async () => {
  const failing: SurchargeClient["quote"][] = [unavailable, async (key) => { throw new Error(`down for ${key}`); }];
  for (const quote of failing) {
    liveServer({ quote });
    const id = await checkout(surchargeOn());
    const shown = await pay(id, withCard({ surcharge: 75 }));
    expect(shown.status).toBe(409);
    expect(shown.data).toEqual({ status: "surcharge_changed", surcharge: 0, percent: null, total: 2500, message: CHANGED });
    expect(s.calls).toHaveLength(0);
    const zero = await pay(id, withCard());
    expect(zero.status).toBe(200);
    expect(s.calls[0]!.amount).toBe("25.00");
    expect(s.calls[0]).not.toHaveProperty("surcharge");
    expect(s.db.getPayment(zero.data.paymentId)).toMatchObject({ amount: 2500, surcharge: 0, surchargeRequestId: null });
    s.stop();
  }
});

test("a new card without a BIN cannot be quoted, so it carries no surcharge", async () => {
  const surcharge = liveServer();
  const id = await checkout(surchargeOn());
  const shown = await pay(id, base({ billing: ADDRESS, surcharge: 75 }));
  expect(shown.status).toBe(409);
  expect(shown.data).toMatchObject({ status: "surcharge_changed", surcharge: 0, total: 2500 });
  const zero = await pay(id, base({ billing: ADDRESS }));
  expect(zero.status).toBe(200);
  expect(s.calls).toHaveLength(1);
  expect(s.calls[0]!.amount).toBe("25.00");
  expect(surcharge.quoteCalls).toHaveLength(0);
});

test("where surcharging does not apply, nothing is quoted and a submitted surcharge is refused, not charged or dropped", async () => {
  const notEnabled = stubSurcharge({ getAccount: async () => ({ enabled: false, percent: 3, displayPercent: "3.00" }) });
  const lookupFails = stubSurcharge({ getAccount: async () => null });
  const cases: { surcharge: ReturnType<typeof stubSurcharge>; config: object; amount: string; asksAccount: boolean }[] = [
    { surcharge: stubSurcharge(), config: { charge: { type: "fixed", amount: 2500 }, fields: { billingAddress: "required" } }, amount: "25.00", asksAccount: false },
    { surcharge: stubSurcharge(), config: { charge: { type: "subscription", amount: 1900, interval: "month", payments: 1 }, fields: { billingAddress: "required" } }, amount: "19.00", asksAccount: false },
    { surcharge: stubSurcharge(), config: { mode: "live", charge: { type: "subscription", amount: 1900, interval: "month", payments: 1 }, fields: { billingAddress: "required" } }, amount: "19.00", asksAccount: false },
    { surcharge: stubSurcharge(), config: surchargeOn({ surcharge: { enabled: false } }), amount: "25.00", asksAccount: false },
    { surcharge: notEnabled, config: surchargeOn(), amount: "25.00", asksAccount: true },
    { surcharge: lookupFails, config: surchargeOn(), amount: "25.00", asksAccount: true },
  ];
  for (const c of cases) {
    s = startTestServer({ keysFor: bothModes, surcharge: c.surcharge });
    const id = await checkout(c.config);
    const attemptId = attempt();
    const shown = await pay(id, withCard({ attemptId, surcharge: 75 }));
    expect(shown.status).toBe(409);
    expect(shown.data).toMatchObject({ status: "surcharge_changed", surcharge: 0, percent: null, message: CHANGED });
    expect(s.calls).toHaveLength(0);
    expect(s.db.getPaymentByAttempt(attemptId)).toBeNull();
    const zero = await pay(id, withCard({ attemptId }));
    expect(zero.status).toBe(200);
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0]!.amount).toBe(c.amount);
    expect(s.calls[0]).not.toHaveProperty("surcharge");
    expect(c.surcharge.quoteCalls).toHaveLength(0);
    expect(c.surcharge.accountCalls.length > 0).toBe(c.asksAccount);
    s.stop();
  }
});

test("a saved card is quoted on the vault's BIN, and a BIN in the body is ignored", async () => {
  const surcharge = liveServer();
  const id = await checkout(surchargeOn({ customer: { vaultId: "vault_ok" } }));
  const body = { attemptId: attempt(), useSavedCard: true, name: "Ada Lovelace", email: "ada@example.com", billing: ADDRESS, bin: CREDIT_BIN, surcharge: 75 };
  const res = await fetch(`${s.url}/api/checkouts/${id}/pay`, json("POST", asShown(s.db, id, body)));
  const text = await res.text();
  expect(res.status).toBe(200);
  expect(surcharge.quoteCalls).toHaveLength(1);
  expect(surcharge.quoteCalls[0]!.input).toMatchObject({ amount: 2500, bin: "411111" });
  expect(s.calls[0]).toMatchObject({ amount: "25.75", surcharge: "0.75", customer_vault_id: "vault_ok" });
  expect(s.calls[0]).not.toHaveProperty("payment_token");
  for (const secret of ["411111", "vault_ok", "req_stub"]) expect(text).not.toContain(secret);
});

test("a saved card whose vault record has no BIN carries no surcharge", async () => {
  const gateway = stubGateway();
  gateway.getVaultCustomer = async () => ({ brand: "visa", last4: "1111", exp: "1029", bin: null });
  const surcharge = liveServer({}, gateway);
  const id = await checkout(surchargeOn({ customer: { vaultId: "vault_ok" } }));
  const saved = { useSavedCard: true, name: "Ada Lovelace", email: "ada@example.com", billing: ADDRESS, bin: CREDIT_BIN };
  expect((await pay(id, { attemptId: attempt(), ...saved, surcharge: 75 })).data).toMatchObject({ status: "surcharge_changed", surcharge: 0, total: 2500 });
  expect((await pay(id, { attemptId: attempt(), ...saved })).status).toBe(200);
  expect(gateway.calls).toHaveLength(1);
  expect(gateway.calls[0]!.amount).toBe("25.00");
  expect(surcharge.quoteCalls).toHaveLength(0);
});

test("a custom amount is quoted on the amount the server validated", async () => {
  const surcharge = liveServer();
  const id = await checkout(surchargeOn({ charge: { type: "custom", minimum: 500 } }));
  // Below the minimum: refused before any quote.
  expect((await pay(id, withCard({ customAmount: 499, surcharge: 14 }))).status).toBe(422);
  expect(surcharge.quoteCalls).toHaveLength(0);
  // 3% of 1234 is 37.02, so 37 cents.
  const r = await pay(id, withCard({ customAmount: 1234, surcharge: 37 }));
  expect(r.status).toBe(200);
  expect(surcharge.quoteCalls[0]!.input.amount).toBe(1234);
  expect(s.calls[0]).toMatchObject({ amount: "12.71", surcharge: "0.37" });
});

test("an invalid submission is reported before any surcharge is checked", async () => {
  const surcharge = liveServer();
  const id = await checkout(surchargeOn());
  const r = await pay(id, base({ bin: CREDIT_BIN, surcharge: 75 }));
  expect(r.status).toBe(422);
  expect(r.data.errors.map((e: any) => e.field)).toContain("billing.address1");
  expect(surcharge.quoteCalls).toHaveLength(0);
});

test("a declined surcharged sale is replayed as the decline", async () => {
  const gateway = stubGateway([{ status: "declined", code: "202", text: "DECLINE" }]);
  liveServer({}, gateway);
  const id = await checkout(surchargeOn());
  const body = withCard({ surcharge: 75 });
  const { value: first, logs } = await captureLogs(() => captureErrors(() => pay(id, body)));
  expect(first.value.status).toBe(402);
  expect(gateway.calls[0]).toMatchObject({ amount: "25.75", surcharge: "0.75" });
  // Nothing was charged, so there is no surcharged sale to log.
  expect(logs.filter((l) => l.includes("surcharge"))).toEqual([]);
  expect(await pay(id, { ...body, surcharge: 0 })).toEqual(first.value);
  expect(gateway.calls).toHaveLength(1);
});

test("a quote that is not a whole positive number of cents, or is refused, is no surcharge", async () => {
  const input = { amount: 2500, bin: CREDIT_BIN, billing: ADDRESS };
  for (const amount of [0.5, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
    expect((await serverSurcharge(stubSurcharge({ quote: quoteOf({ amount }) }), "k", input)).amount).toBe(0);
  }
  expect(await serverSurcharge(stubSurcharge({ quote: quoteOf({ allowed: false, amount: 75, percent: 3, reason: "state_prohibition" }) }), "k", input))
    .toEqual({ amount: 0, percent: null, reason: "state_prohibition", requestId: "req_stub" });
});

test("without a BIN or a full billing address nothing is quoted", async () => {
  const client = stubSurcharge();
  const none = { amount: 0, percent: null, reason: "unavailable", requestId: null };
  expect(await serverSurcharge(client, "k", { amount: 2500, bin: null, billing: ADDRESS })).toEqual(none);
  expect(await serverSurcharge(client, "k", { amount: 2500, bin: "", billing: ADDRESS })).toEqual(none);
  for (const missing of ["address1", "city", "state", "zip"]) {
    expect(await serverSurcharge(client, "k", { amount: 2500, bin: CREDIT_BIN, billing: { ...ADDRESS, [missing]: "" } })).toEqual(none);
  }
  expect(client.quoteCalls).toHaveLength(0);
});

test("a gateway quote above 4% of the amount is never charged", async () => {
  // The real client over a canned gateway: surcharging is on, and every card is quoted 5% ($1.25 on $25.00).
  const asked: string[] = [];
  const gatewayReplies = (async (url: string | URL | Request) => {
    asked.push(String(url));
    return String(url).endsWith("/customer_fees/config")
      ? Response.json({ surcharge: { enabled: true, value: "3.00" } })
      : Response.json({ surcharge: { allowed: true, max_percent: 5, max_amount: 1.25 }, applied_cap: "merchant_cap", request_id: "req_over" });
  }) as typeof fetch;
  s = startTestServer({ keysFor: bothModes, surcharge: createSurchargeClient(gatewayReplies) });
  const id = await checkout(surchargeOn());
  const { value: shown, logs } = await captureErrors(() => pay(id, withCard({ surcharge: 125 })));
  expect(shown.status).toBe(409);
  expect(shown.data).toEqual({ status: "surcharge_changed", surcharge: 0, percent: null, total: 2500, message: CHANGED });
  expect(logs).toHaveLength(1);
  expect(logs[0]).toContain("125 cents on 2500 cents");
  expect(s.calls).toHaveLength(0);
  const { value: zero } = await captureErrors(() => pay(id, withCard()));
  expect(zero.status).toBe(200);
  expect(s.calls).toHaveLength(1);
  expect(s.calls[0]!.amount).toBe("25.00");
  expect(s.calls[0]).not.toHaveProperty("surcharge");
  expect(s.db.getPayment(zero.data.paymentId)).toMatchObject({ amount: 2500, surcharge: 0 });
  expect(asked.filter((u) => u.endsWith("/surcharge/eligibility"))).toHaveLength(2);
});

test("a quote without a rate gets one worked out from the amounts, to two decimals", async () => {
  const input = { amount: 2500, bin: CREDIT_BIN, billing: ADDRESS };
  expect(await serverSurcharge(stubSurcharge({ quote: quoteOf({ amount: 62 }) }), "k", input))
    .toEqual({ amount: 62, percent: 2.48, reason: "merchant_cap", requestId: "req_stub" });
  expect((await serverSurcharge(stubSurcharge({ quote: quoteOf({ amount: 75 }) }), "k", input)).percent).toBe(3);
  expect((await serverSurcharge(stubSurcharge({ quote: quoteOf({ amount: 3 }) }), "k", { ...input, amount: 999 })).percent).toBe(0.3);
  // A quoted rate is kept as it is, and no surcharge has no rate.
  expect((await serverSurcharge(stubSurcharge({ quote: quoteOf({ amount: 62, percent: 2.49 }) }), "k", input)).percent).toBe(2.49);

  liveServer({ quote: quoteOf({ amount: 62 }) });
  const id = await checkout(surchargeOn());
  const attemptId = attempt();
  expect((await pay(id, withCard({ attemptId }))).data).toEqual({ status: "surcharge_changed", surcharge: 62, percent: 2.48, total: 2562, message: CHANGED });
  const paid = await pay(id, withCard({ attemptId, surcharge: 62 }));
  expect((await receiptOf(paid.data.paymentId)).data).toMatchObject({ amount: 2562, surcharge: 62, surchargePercent: 2.48 });
});

// ---- surcharge hardening -------------------------------------------------------------------------------------

test("a quote over the 4% ceiling is no surcharge, whatever client is plugged in", async () => {
  // This client does not apply the ceiling itself: 5,000,000 cents on a 2,500 cent base.
  liveServer({ quote: quoteOf({ amount: 5_000_000, percent: 3 }) });
  const id = await checkout(surchargeOn());
  const over = await pay(id, withCard({ surcharge: 5_000_000 }));
  expect(over.status).toBe(409);
  expect(over.data).toEqual({ status: "surcharge_changed", surcharge: 0, percent: null, total: 2500, message: CHANGED });
  expect(s.calls).toHaveLength(0);
  // 4% of 2,500 is exactly 100: that is still allowed, and 101 is not.
  s.stop();
  liveServer({ quote: quoteOf({ amount: 100, percent: 4 }) });
  expect((await pay(await checkout(surchargeOn()), withCard({ surcharge: 100 }))).data.status).toBe("paid");
  s.stop();
  liveServer({ quote: quoteOf({ amount: 101, percent: 4.04 }) });
  expect((await pay(await checkout(surchargeOn()), withCard({ surcharge: 101 }))).data).toMatchObject({ status: "surcharge_changed", surcharge: 0 });
});

test("a quote that never arrives is no surcharge, and the payment is not held open", async () => {
  const never: SurchargeClient["quote"] = () => new Promise(() => {});
  const surcharge = stubSurcharge({ quote: never });
  s = startTestServer({ keysFor: bothModes, surcharge, surchargeLimitMs: 30 });
  const id = await checkout(surchargeOn());
  const shown = await pay(id, withCard({ surcharge: 75 }));
  expect(shown.status).toBe(409);
  expect(shown.data).toEqual({ status: "surcharge_changed", surcharge: 0, percent: null, total: 2500, message: CHANGED });
  expect(s.calls).toHaveLength(0);
  const plain = await pay(id, withCard({ surcharge: 0 }));
  expect(plain.data.status).toBe("paid");
  expect(s.calls[0]).toMatchObject({ amount: "25.00" });
  expect("surcharge" in s.calls[0]!).toBe(false);
});

test("a surcharge that would take the charge over the largest amount is no surcharge", async () => {
  // The stub quotes 3%, rounded down. 97,087,378 + 2,912,621 is exactly 99,999,999; one cent more goes over.
  liveServer();
  const custom = surchargeOn({ charge: { type: "custom", minimum: 100 } });
  const atLimit = await pay(await checkout(custom), withCard({ customAmount: 97_087_378, surcharge: 2_912_621 }));
  expect(atLimit.data.status).toBe("paid");
  expect(s.calls[0]).toMatchObject({ amount: "999999.99", surcharge: "29126.21" });
  const id = await checkout(custom);
  const over = await pay(id, withCard({ customAmount: 97_087_379, surcharge: 2_912_621 }));
  expect(over.data).toMatchObject({ status: "surcharge_changed", surcharge: 0, total: 97_087_379 });
  expect(s.calls).toHaveLength(1);
  expect((await pay(id, withCard({ customAmount: 97_087_379, surcharge: 0 }))).data.status).toBe("paid");
  expect(s.calls[1]).toMatchObject({ amount: "970873.79" });
});

test("a success link is returned with the payment and transaction in its query, and again on a replay", async () => {
  s = startTestServer();
  const id = await checkout({
    charge: { type: "fixed", amount: 2500 },
    redirects: { successUrl: "https://shop.example/thanks?from=checkout", cancelUrl: "https://shop.example/cart" },
  });
  const body = base();
  const r = await pay(id, body);
  expect(r.data.status).toBe("paid");
  // Our own receipt is still there for the merchant to link to.
  expect(r.data.receiptUrl).toBe(`/c/${id}/success?payment=${r.data.paymentId}`);
  expect(r.data.redirectUrl).toBe(`https://shop.example/thanks?from=checkout&payment_id=${r.data.paymentId}&transaction_id=1000`);

  // The link is the one the payment was made under, whatever the checkout says later.
  await patch(id, { redirects: { successUrl: "https://shop.example/other" } });
  const again = await pay(id, body);
  expect(again.data.redirectUrl).toBe(r.data.redirectUrl);
  expect(s.calls).toHaveLength(1);
});

test("without a success link the paid answer names no other page", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 2500 } });
  const r = await pay(id, base());
  expect(r.data.status).toBe("paid");
  expect("redirectUrl" in r.data).toBe(false);
});

test("the public view carries the cancel link and never the success link", async () => {
  s = startTestServer();
  const id = await checkout({
    charge: { type: "fixed", amount: 2500 },
    redirects: { successUrl: "https://shop.example/thanks", cancelUrl: "https://shop.example/cart" },
  });
  const text = await (await fetch(`${s.url}/api/checkouts/${id}/public`)).text();
  expect(JSON.parse(text).cancelUrl).toBe("https://shop.example/cart");
  expect(text).not.toContain("thanks");
});

test("a checkout that emails receipts asks the gateway to send one, and one that does not says nothing", async () => {
  s = startTestServer();
  const on = await checkout({ charge: { type: "fixed", amount: 2500 }, receipt: { email: true } });
  await pay(on, base());
  expect(s.calls[0]!.customer_receipt).toBe("true");
  expect(s.calls[0]!.email).toBe("ada@example.com");

  const off = await checkout({ charge: { type: "fixed", amount: 2500 } });
  await pay(off, base());
  expect("customer_receipt" in s.calls[1]!).toBe(false);
});

test("a subscription that emails receipts asks for them on the later charges too", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "subscription", amount: 2900, interval: "month" }, receipt: { email: true } });
  await pay(id, base());
  expect(s.calls).toHaveLength(2);
  expect(s.calls[0]!.customer_receipt).toBe("true");
  expect(s.calls[1]).toMatchObject({ recurring: "add_subscription", customer_receipt: "true" });
});

test("the customer's order ID and PO number go to the gateway under its own names, and onto the receipt", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 2500 }, fields: { orderId: "required", poNumber: "optional" } });
  const r = await pay(id, base({ orderId: "ORD-5512", poNumber: "PO 88-1" }));
  expect(r.data.status).toBe("paid");
  expect(s.calls[0]).toMatchObject({ orderid: "ORD-5512", ponumber: "PO 88-1" });
  // The payment's own ID gives up its usual place and is still on the sale.
  expect(s.calls[0]!.merchant_defined_field_20).toBe(r.data.paymentId);
  const receipt = (await receiptOf(r.data.paymentId)).data;
  expect(receipt).toMatchObject({ orderId: "ORD-5512", poNumber: "PO 88-1" });
});

test("without an order ID from the customer the payment's ID is the order ID, as before", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 2500 }, fields: { orderId: "optional", poNumber: "optional" } });
  const r = await pay(id, base());
  expect(s.calls[0]!.orderid).toBe(r.data.paymentId);
  expect("merchant_defined_field_20" in s.calls[0]!).toBe(false);
  expect("ponumber" in s.calls[0]!).toBe(false);
  expect((await receiptOf(r.data.paymentId)).data).toMatchObject({ orderId: null, poNumber: null });
});

test("references posted to a checkout that does not ask for them are dropped, and a required one is asked for", async () => {
  s = startTestServer();
  const plain = await checkout({ charge: { type: "fixed", amount: 2500 } });
  const r = await pay(plain, base({ orderId: "ORD-1", poNumber: "PO-1" }));
  expect(s.calls[0]!.orderid).toBe(r.data.paymentId);
  expect("ponumber" in s.calls[0]!).toBe(false);

  const asks = await checkout({ charge: { type: "fixed", amount: 2500 }, fields: { poNumber: "required", orderId: "required" } });
  const missing = await pay(asks, base());
  expect(missing.status).toBe(422);
  expect(missing.data.errors).toEqual([
    { field: "poNumber", message: "Enter your PO number" }, { field: "orderId", message: "Enter your order ID" },
  ]);
  expect(s.calls).toHaveLength(1);
});

test("a subscription is filed under the customer's order ID too", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "subscription", amount: 2900, interval: "month" }, fields: { orderId: "required" } });
  await pay(id, base({ orderId: "ORD-77" }));
  expect(s.calls[0]!.orderid).toBe("ORD-77");
  expect(s.calls[1]).toMatchObject({ recurring: "add_subscription", orderid: "ORD-77" });
});

test("a subscription checkout that names a portal puts a manage link on the receipt", async () => {
  const gateway = stubGateway([{ transactionId: "5001" }, { subscriptionId: "888" }]);
  s = startTestServer({ gateway });
  const portal = await (await fetch(`${s.url}/api/portals`, json("POST", { name: "Members" }))).json() as any;
  const id = await checkout({ charge: { type: "subscription", amount: 2900, interval: "month" }, manage: { portalId: portal.id } });
  const r = await pay(id, base());
  expect(r.data.status).toBe("paid");
  const receipt = await (await fetch(`${s.url}/api/payments/${r.data.paymentId}/receipt`)).json() as any;
  expect(receipt.manageUrl).toMatch(/^\/m\/[A-Za-z0-9_-]{43}$/);
  // The same link each time the receipt is opened.
  expect((await (await fetch(`${s.url}/api/payments/${r.data.paymentId}/receipt`)).json() as any).manageUrl).toBe(receipt.manageUrl);

  // The link opens that subscription, and its history has the first payment with its receipt.
  gateway.subscriptions = [{
    id: "888", plan: { id: "x", name: "", amount: 2900, every: { unit: "month", count: 1 }, payments: null },
    nextChargeDate: "2026-11-08", completedPayments: 0, card: { brand: "visa", last4: "1111", exp: "1029" }, email: null,
  }];
  const page = await (await fetch(`${s.url}/api/manage/${receipt.manageUrl.slice(3)}`)).json() as any;
  expect(page.state).toBe("active");
  expect(page.history).toEqual([expect.objectContaining({ id: "5001", amount: 2900, status: "paid", receiptUrl: `/c/${id}/success?payment=${r.data.paymentId}` })]);
});

test("a checkout cannot name a portal that is not its own, and a one-time receipt has no manage link", async () => {
  s = startTestServer();
  const res = await fetch(`${s.url}/api/checkouts`, json("POST", { name: "Club", charge: { type: "subscription", amount: 2900, interval: "month" }, manage: { portalId: "po_nope" } }));
  expect(res.status).toBe(422);
  expect((await res.json() as any).errors).toEqual([{ field: "manage.portalId", message: "Choose one of your portals" }]);

  // A portal in the other mode is not this checkout's either.
  const live = await (await fetch(`${s.url}/api/portals`, json("POST", { name: "Live members", mode: "live" }))).json() as any;
  const cross = await fetch(`${s.url}/api/checkouts`, json("POST", { name: "Club", charge: { type: "subscription", amount: 2900, interval: "month" }, manage: { portalId: live.id } }));
  expect(cross.status).toBe(422);

  const id = await checkout({ charge: { type: "fixed", amount: 2500 } });
  const r = await pay(id, base());
  expect((await (await fetch(`${s.url}/api/payments/${r.data.paymentId}/receipt`)).json() as any).manageUrl).toBeNull();
});

test("a portal deleted after the checkout was saved leaves the payment whole, without a link", async () => {
  const gateway = stubGateway([{ transactionId: "5002" }, { subscriptionId: "889" }]);
  s = startTestServer({ gateway });
  const portal = await (await fetch(`${s.url}/api/portals`, json("POST", { name: "Members" }))).json() as any;
  const id = await checkout({ charge: { type: "subscription", amount: 2900, interval: "month" }, manage: { portalId: portal.id } });
  await fetch(`${s.url}/api/portals/${portal.id}`, { method: "DELETE" });
  const r = await pay(id, base());
  expect(r.data.status).toBe("paid");
  expect((await (await fetch(`${s.url}/api/payments/${r.data.paymentId}/receipt`)).json() as any).manageUrl).toBeNull();
});

test("a checkout whose portal has gone can still be saved, and loses the portal", async () => {
  s = startTestServer();
  const portal = await (await fetch(`${s.url}/api/portals`, json("POST", { name: "Members" }))).json() as any;
  const id = await checkout({ charge: { type: "subscription", amount: 2900, interval: "month" }, manage: { portalId: portal.id } });
  await fetch(`${s.url}/api/portals/${portal.id}`, { method: "DELETE" });
  const saved = await fetch(`${s.url}/api/checkouts/${id}`, json("PATCH", { name: "Renamed" }));
  expect(saved.status).toBe(200);
  expect((await saved.json() as any).config).toMatchObject({ name: "Renamed", manage: { portalId: null } });
  // Naming a portal that is not there is still refused.
  expect((await fetch(`${s.url}/api/checkouts/${id}`, json("PATCH", { manage: { portalId: "po_nope" } }))).status).toBe(422);
});

test("a portal moved to the other mode after the checkout was saved gives no link", async () => {
  const gateway = stubGateway([{ transactionId: "5003" }, { subscriptionId: "890" }]);
  s = startTestServer({ gateway });
  const portal = await (await fetch(`${s.url}/api/portals`, json("POST", { name: "Members" }))).json() as any;
  const id = await checkout({ charge: { type: "subscription", amount: 2900, interval: "month" }, manage: { portalId: portal.id } });
  await fetch(`${s.url}/api/portals/${portal.id}`, json("PATCH", { mode: "live" }));
  const r = await pay(id, base());
  expect(r.data.status).toBe("paid");
  expect((await (await fetch(`${s.url}/api/payments/${r.data.paymentId}/receipt`)).json() as any).manageUrl).toBeNull();
});

test("a receipt stops showing the manage link once its portal is deleted", async () => {
  const gateway = stubGateway([{ transactionId: "5004" }, { subscriptionId: "891" }]);
  s = startTestServer({ gateway });
  const portal = await (await fetch(`${s.url}/api/portals`, json("POST", { name: "Members" }))).json() as any;
  const id = await checkout({ charge: { type: "subscription", amount: 2900, interval: "month" }, manage: { portalId: portal.id } });
  const r = await pay(id, base());
  const receipt = () => fetch(`${s.url}/api/payments/${r.data.paymentId}/receipt`).then((x) => x.json()) as Promise<any>;
  expect((await receipt()).manageUrl).toMatch(/^\/m\//);
  await fetch(`${s.url}/api/portals/${portal.id}`, { method: "DELETE" });
  expect((await receipt()).manageUrl).toBeNull();
});
