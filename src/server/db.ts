import { Database } from "bun:sqlite";
import type { CheckoutConfig } from "../shared/config";

export type CheckoutRow = { id: string; config: CheckoutConfig; createdAt: string; updatedAt: string };
export type PaymentStatus = "pending" | "paid" | "failed" | "unknown";
export type PaymentRow = {
  id: string; checkoutId: string; attemptId: string; status: PaymentStatus; amount: number;
  transactionId: string | null; subscriptionId: string | null; subscriptionError: string | null;
  cardBrand: string | null; cardLast4: string | null; message: string | null;
  nextBillingDate: string | null; customerVaultId: string | null; createdAt: string;
};
type PaymentPatch = Partial<Omit<PaymentRow, "id" | "checkoutId" | "attemptId" | "createdAt">>;

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
export function newId(prefix: "co" | "pay" | "cv"): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `${prefix}_${Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("")}`;
}

const COLUMNS: Record<keyof PaymentPatch, string> = {
  status: "status", amount: "amount", transactionId: "transaction_id",
  subscriptionId: "subscription_id", subscriptionError: "subscription_error",
  cardBrand: "card_brand", cardLast4: "card_last4", message: "message",
  nextBillingDate: "next_billing_date", customerVaultId: "customer_vault_id",
};

export function createDb(path: string) {
  const db = new Database(path, { create: true });
  db.run(`CREATE TABLE IF NOT EXISTS checkouts (
    id TEXT PRIMARY KEY, config TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
  db.run(`CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY, checkout_id TEXT NOT NULL, attempt_id TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending', amount INTEGER NOT NULL,
    transaction_id TEXT, subscription_id TEXT, subscription_error TEXT,
    card_brand TEXT, card_last4 TEXT, message TEXT, next_billing_date TEXT, customer_vault_id TEXT,
    created_at TEXT NOT NULL)`);

  const toCheckout = (r: any): CheckoutRow => ({
    id: r.id, config: JSON.parse(r.config), createdAt: r.created_at, updatedAt: r.updated_at,
  });
  const toPayment = (r: any): PaymentRow => ({
    id: r.id, checkoutId: r.checkout_id, attemptId: r.attempt_id, status: r.status, amount: r.amount,
    transactionId: r.transaction_id, subscriptionId: r.subscription_id,
    subscriptionError: r.subscription_error, cardBrand: r.card_brand, cardLast4: r.card_last4,
    message: r.message, nextBillingDate: r.next_billing_date, customerVaultId: r.customer_vault_id, createdAt: r.created_at,
  });
  const now = () => new Date().toISOString();

  return {
    insertCheckout(id: string, config: CheckoutConfig) {
      db.query("INSERT INTO checkouts VALUES (?, ?, ?, ?)").run(id, JSON.stringify(config), now(), now());
    },
    getCheckout(id: string): CheckoutRow | null {
      const r = db.query("SELECT * FROM checkouts WHERE id = ?").get(id);
      return r ? toCheckout(r) : null;
    },
    updateCheckout(id: string, config: CheckoutConfig): boolean {
      const r = db.query("UPDATE checkouts SET config = ?, updated_at = ? WHERE id = ?")
        .run(JSON.stringify(config), now(), id);
      return r.changes > 0;
    },
    listCheckouts(): CheckoutRow[] {
      return db.query("SELECT * FROM checkouts ORDER BY created_at DESC").all().map(toCheckout);
    },
    insertPayment(p: { id: string; checkoutId: string; attemptId: string; amount: number; cardBrand: string | null; cardLast4: string | null }): boolean {
      const r = db.query(`INSERT OR IGNORE INTO payments
        (id, checkout_id, attempt_id, amount, card_brand, card_last4, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(p.id, p.checkoutId, p.attemptId, p.amount, p.cardBrand, p.cardLast4, now());
      return r.changes > 0;
    },
    getPayment(id: string): PaymentRow | null {
      const r = db.query("SELECT * FROM payments WHERE id = ?").get(id);
      return r ? toPayment(r) : null;
    },
    getPaymentByAttempt(attemptId: string): PaymentRow | null {
      const r = db.query("SELECT * FROM payments WHERE attempt_id = ?").get(attemptId);
      return r ? toPayment(r) : null;
    },
    updatePayment(id: string, patch: PaymentPatch) {
      const keys = Object.keys(patch) as (keyof PaymentPatch)[];
      if (keys.length === 0) return;
      const sets = keys.map((k) => `${COLUMNS[k]} = ?`).join(", ");
      db.query(`UPDATE payments SET ${sets} WHERE id = ?`).run(...keys.map((k) => patch[k] as any), id);
    },
  };
}
export type Db = ReturnType<typeof createDb>;
