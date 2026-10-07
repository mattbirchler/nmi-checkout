import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { createDb, newId } from "../src/server/db";
import { parseConfig } from "../src/shared/config";

const config = () => {
  const r = parseConfig({ name: "Invoice", charge: { type: "fixed", amount: 2500 } });
  if (!r.ok) throw new Error("bad fixture");
  return r.config;
};

test("checkout round trip", () => {
  const db = createDb(":memory:");
  const id = newId("co");
  expect(id).toMatch(/^co_[A-Za-z0-9]{16}$/);
  db.insertCheckout(id, config());
  expect(db.getCheckout(id)!.config.name).toBe("Invoice");
  expect(db.getCheckout("co_missing")).toBeNull();
  expect(db.updateCheckout(id, { ...config(), name: "Renamed" })).toBe(true);
  expect(db.updateCheckout("co_missing", config())).toBe(false);
  expect(db.listCheckouts().map((c) => c.config.name)).toEqual(["Renamed"]);
});

test("payments are unique per attempt", () => {
  const db = createDb(":memory:");
  db.insertCheckout("co_1", config());
  const base = { checkoutId: "co_1", attemptId: "a-1", amount: 2500, cardBrand: "visa", cardLast4: "1111", totals: null, snapshot: null };
  expect(db.insertPayment({ id: "pay_1", ...base })).toBe(true);
  expect(db.insertPayment({ id: "pay_2", ...base })).toBe(false);
  expect(db.getPaymentByAttempt("a-1")!.id).toBe("pay_1");
  expect(db.getPayment("pay_1")!.status).toBe("pending");
  db.updatePayment("pay_1", { status: "paid", transactionId: "123" });
  const p = db.getPayment("pay_1")!;
  expect(p.status).toBe("paid");
  expect(p.transactionId).toBe("123");
  expect(p.cardLast4).toBe("1111");
});

test("vault ids and the payment customer_vault_id column", () => {
  expect(newId("cv")).toMatch(/^cv_[A-Za-z0-9]{16}$/);
  const db = createDb(":memory:");
  db.insertCheckout("co_1", config());
  db.insertPayment({ id: "pay_1", checkoutId: "co_1", attemptId: "a-1", amount: 100, cardBrand: null, cardLast4: null, totals: null, snapshot: null });
  expect(db.getPayment("pay_1")!.customerVaultId).toBeNull();
  db.updatePayment("pay_1", { customerVaultId: "cv_abc" });
  expect(db.getPayment("pay_1")!.customerVaultId).toBe("cv_abc");
});

test("only a repeated attempt is ignored; any other conflict throws", () => {
  const db = createDb(":memory:");
  db.insertCheckout("co_1", config());
  const row = { checkoutId: "co_1", amount: 100, cardBrand: null, cardLast4: null, totals: null, snapshot: null };
  expect(db.insertPayment({ id: "pay_1", attemptId: "a-1", ...row })).toBe(true);
  expect(db.insertPayment({ id: "pay_2", attemptId: "a-1", ...row })).toBe(false);
  expect(() => db.insertPayment({ id: "pay_1", attemptId: "a-2", ...row })).toThrow();
});

test("a payment keeps the totals and receipt snapshot it was inserted with", () => {
  const db = createDb(":memory:");
  const c = config();
  db.insertCheckout("co_1", c);
  const totals = { lines: [{ label: "Mug", detail: "Qty 2", amount: 2400 }], subtotal: 2400, tax: 198, shipping: 500, total: 3098 };
  const snapshot = { headline: "Acme", thankYou: "Cheers", branding: c.branding, mode: c.mode, interval: null, surcharge: 0, surchargePercent: null };
  db.insertPayment({ id: "pay_1", checkoutId: "co_1", attemptId: "a-1", amount: 3098, cardBrand: null, cardLast4: null, totals, snapshot });
  const p = db.getPayment("pay_1")!;
  expect(p.totals).toEqual(totals);
  expect(p.snapshot).toEqual(snapshot);
  expect(p.failureKind).toBeNull();
  db.updatePayment("pay_1", { status: "failed", failureKind: "error" });
  expect(db.getPayment("pay_1")!.failureKind).toBe("error");
});

test("a database file from before payments gained columns is adopted", () => {
  const old = new Database(":memory:");
  old.run(`CREATE TABLE checkouts (
    id TEXT PRIMARY KEY, config TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
  old.run(`CREATE TABLE payments (
    id TEXT PRIMARY KEY, checkout_id TEXT NOT NULL, attempt_id TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending', amount INTEGER NOT NULL,
    transaction_id TEXT, subscription_id TEXT, subscription_error TEXT,
    card_brand TEXT, card_last4 TEXT, message TEXT, next_billing_date TEXT,
    created_at TEXT NOT NULL)`);
  const db = createDb(old);
  db.insertCheckout("co_1", config());
  const totals = { lines: [], subtotal: 2500, tax: 0, shipping: 0, total: 2500 };
  expect(db.insertPayment({
    id: "pay_1", checkoutId: "co_1", attemptId: "a-1", amount: 2500, cardBrand: "visa", cardLast4: "1111",
    totals, snapshot: null,
  })).toBe(true);
  db.updatePayment("pay_1", { status: "failed", failureKind: "declined", customerVaultId: "cv_1" });
  expect(db.getPayment("pay_1")).toMatchObject({ totals, failureKind: "declined", customerVaultId: "cv_1" });
});

test("deleteCheckout removes a checkout and says whether it existed", () => {
  const db = createDb(":memory:");
  db.insertCheckout("co_1", config());
  expect(db.deleteCheckout("co_1")).toBe(true);
  expect(db.getCheckout("co_1")).toBeNull();
  expect(db.deleteCheckout("co_1")).toBe(false);
});

test("a payment keeps its surcharge and the eligibility request id, and has none by default", () => {
  const db = createDb(":memory:");
  const c = config();
  db.insertCheckout("co_1", c);
  const row = { checkoutId: "co_1", cardBrand: null, cardLast4: null, totals: null };
  const snapshot = { headline: "", thankYou: "", branding: c.branding, mode: c.mode, interval: null, surcharge: 62, surchargePercent: 2.49 };
  db.insertPayment({ id: "pay_1", attemptId: "a-1", amount: 2562, snapshot, surcharge: 62, surchargeRequestId: "req_1", ...row });
  expect(db.getPayment("pay_1")).toMatchObject({ amount: 2562, surcharge: 62, surchargeRequestId: "req_1", snapshot });
  db.insertPayment({ id: "pay_2", attemptId: "a-2", amount: 2500, snapshot: null, ...row });
  expect(db.getPayment("pay_2")).toMatchObject({ surcharge: 0, surchargeRequestId: null });
});

test("a snapshot stored before surcharging loads with a surcharge of zero", () => {
  const raw = new Database(":memory:");
  const db = createDb(raw);
  const c = config();
  db.insertCheckout("co_1", c);
  db.insertPayment({ id: "pay_1", checkoutId: "co_1", attemptId: "a-1", amount: 2500, cardBrand: null, cardLast4: null, totals: null, snapshot: null });
  const old = { headline: "Acme", thankYou: "Cheers", branding: c.branding, mode: c.mode, interval: null };
  raw.query("UPDATE payments SET snapshot = ? WHERE id = ?").run(JSON.stringify(old), "pay_1");
  expect(db.getPayment("pay_1")!.snapshot).toEqual({ ...old, surcharge: 0, surchargePercent: null });
});

test("a database file from before surcharging gains the surcharge columns and keeps its payments", () => {
  const old = new Database(":memory:");
  old.run(`CREATE TABLE checkouts (
    id TEXT PRIMARY KEY, config TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
  old.run(`CREATE TABLE payments (
    id TEXT PRIMARY KEY, checkout_id TEXT NOT NULL, attempt_id TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending', amount INTEGER NOT NULL,
    transaction_id TEXT, subscription_id TEXT, subscription_error TEXT,
    card_brand TEXT, card_last4 TEXT, message TEXT, next_billing_date TEXT, customer_vault_id TEXT,
    totals TEXT, snapshot TEXT, failure_kind TEXT,
    created_at TEXT NOT NULL)`);
  old.run(`INSERT INTO payments (id, checkout_id, attempt_id, status, amount, created_at)
    VALUES ('pay_old', 'co_1', 'a-old', 'paid', 2500, '2026-09-01T00:00:00.000Z')`);
  const db = createDb(old);
  expect(db.getPayment("pay_old")).toMatchObject({ status: "paid", amount: 2500, surcharge: 0, surchargeRequestId: null });
  db.insertPayment({
    id: "pay_new", checkoutId: "co_1", attemptId: "a-new", amount: 2562, cardBrand: null, cardLast4: null,
    totals: null, snapshot: null, surcharge: 62, surchargeRequestId: "req_2",
  });
  expect(db.getPayment("pay_new")).toMatchObject({ surcharge: 62, surchargeRequestId: "req_2" });
  // Opening it a second time changes nothing.
  expect(createDb(old).getPayment("pay_new")).toMatchObject({ surcharge: 62, surchargeRequestId: "req_2" });
});

test("a checkout stored before a setting existed is read with that setting's default", () => {
  const db = createDb(":memory:");
  // As an older version saved it: no links, no receipt switch, no order ID or PO number field.
  const { redirects: _r, receipt: _e, ...older } = config() as any;
  const { orderId: _o, poNumber: _p, ...fields } = older.fields;
  db.insertCheckout("co_old", { ...older, fields } as any);
  const read = db.getCheckout("co_old")!.config;
  expect(read.redirects).toEqual({ successUrl: null, cancelUrl: null });
  expect(read.receipt).toEqual({ email: false });
  expect(read.fields).toMatchObject({ orderId: "off", poNumber: "off", email: "required" });
  expect(db.listCheckouts()[0]!.config.redirects.cancelUrl).toBeNull();
});
