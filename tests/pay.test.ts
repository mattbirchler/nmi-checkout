import { test, expect, afterEach, beforeEach } from "bun:test";
import { startTestServer, stubGateway, json, STUB_KEYS } from "./helpers";
import { GatewayUnreachable } from "../src/server/gateway";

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
  const res = await fetch(`${s.url}/api/checkouts/${id}/pay`, json("POST", body));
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
  await pay(id, base());
  expect(s.calls).toHaveLength(1);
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
    "amount", "branding", "cardBrand", "cardLast4", "checkoutId", "headline", "lines", "mode", "paidAt",
    "paymentId", "shipping", "subscription", "subtotal", "tax", "thankYou", "transactionId",
  ]);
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
