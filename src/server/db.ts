import { Database } from "bun:sqlite";
import type { CheckoutConfig } from "../shared/config";
import type { Totals } from "../shared/amount";

export type CheckoutRow = { id: string; config: CheckoutConfig; createdAt: string; updatedAt: string };
export type PaymentStatus = "pending" | "paid" | "failed" | "unknown";
/** What a receipt shows from the checkout's configuration, as it was when the payment was made. */
export type ReceiptSnapshot = {
  headline: string; thankYou: string; branding: CheckoutConfig["branding"]; mode: CheckoutConfig["mode"];
  interval: "week" | "month" | "year" | null;
  /** In cents, and zero on a snapshot stored before surcharging. The percent is the quoted rate, as 2.49 for 2.49%. */
  surcharge: number; surchargePercent: number | null;
};
export type PaymentRow = {
  /** `amount` is what was charged, in cents, including `surcharge`. */
  id: string; checkoutId: string; attemptId: string; status: PaymentStatus; amount: number;
  /** `surchargeRequestId` is the gateway's id for the eligibility check behind this payment, kept for tracing only. */
  surcharge: number; surchargeRequestId: string | null;
  /** Null on rows written before receipts were snapshotted. */
  totals: Totals | null; snapshot: ReceiptSnapshot | null;
  /** For a failed payment: whether the gateway declined it or reported an error. */
  failureKind: "declined" | "error" | null;
  transactionId: string | null; subscriptionId: string | null; subscriptionError: string | null;
  cardBrand: string | null; cardLast4: string | null; message: string | null;
  nextBillingDate: string | null; customerVaultId: string | null; createdAt: string;
};
type PaymentPatch = Partial<Omit<PaymentRow, "id" | "checkoutId" | "attemptId" | "createdAt" | "totals" | "snapshot" | "surcharge" | "surchargeRequestId">>;
export type NewPayment = Pick<PaymentRow, "id" | "checkoutId" | "attemptId" | "amount" | "cardBrand" | "cardLast4" | "totals" | "snapshot">
  & Partial<Pick<PaymentRow, "surcharge" | "surchargeRequestId">>;

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
export function newId(prefix: "co" | "pay" | "cv"): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `${prefix}_${Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("")}`;
}

const COLUMNS: Record<keyof PaymentPatch, string> = {
  status: "status", amount: "amount", transactionId: "transaction_id",
  subscriptionId: "subscription_id", subscriptionError: "subscription_error",
  cardBrand: "card_brand", cardLast4: "card_last4", message: "message",
  nextBillingDate: "next_billing_date", customerVaultId: "customer_vault_id", failureKind: "failure_kind",
};

/** Columns added after the first release, each nullable or with a default. A database file created earlier is brought up to date at startup. */
const ADDED_COLUMNS: Record<string, Record<string, string>> = {
  checkouts: {},
  payments: {
    customer_vault_id: "TEXT", totals: "TEXT", snapshot: "TEXT", failure_kind: "TEXT",
    surcharge: "INTEGER NOT NULL DEFAULT 0", surcharge_request_id: "TEXT",
  },
};

function addMissingColumns(db: Database) {
  for (const [table, columns] of Object.entries(ADDED_COLUMNS)) {
    const have = new Set((db.query(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
    for (const [name, type] of Object.entries(columns))
      if (!have.has(name)) db.run(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
  }
}

/** Opens the database at `path` (or adopts an open one), creating or updating its tables. */
export function createDb(source: string | Database) {
  const db = typeof source === "string" ? new Database(source, { create: true }) : source;
  db.run(`CREATE TABLE IF NOT EXISTS checkouts (
    id TEXT PRIMARY KEY, config TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
  db.run(`CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY, checkout_id TEXT NOT NULL, attempt_id TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending', amount INTEGER NOT NULL,
    transaction_id TEXT, subscription_id TEXT, subscription_error TEXT,
    card_brand TEXT, card_last4 TEXT, message TEXT, next_billing_date TEXT, customer_vault_id TEXT,
    totals TEXT, snapshot TEXT, failure_kind TEXT,
    surcharge INTEGER NOT NULL DEFAULT 0, surcharge_request_id TEXT,
    created_at TEXT NOT NULL)`);
  // Facts about the database itself, such as whether the samples have been added.
  db.run("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  addMissingColumns(db);

  const toCheckout = (r: any): CheckoutRow => ({
    id: r.id, config: JSON.parse(r.config), createdAt: r.created_at, updatedAt: r.updated_at,
  });
  const toPayment = (r: any): PaymentRow => ({
    id: r.id, checkoutId: r.checkout_id, attemptId: r.attempt_id, status: r.status, amount: r.amount,
    transactionId: r.transaction_id, subscriptionId: r.subscription_id,
    subscriptionError: r.subscription_error, cardBrand: r.card_brand, cardLast4: r.card_last4,
    message: r.message, nextBillingDate: r.next_billing_date, customerVaultId: r.customer_vault_id, createdAt: r.created_at,
    totals: r.totals ? JSON.parse(r.totals) : null,
    // A snapshot stored before surcharging has no surcharge fields.
    snapshot: r.snapshot ? { surcharge: 0, surchargePercent: null, ...JSON.parse(r.snapshot) } : null,
    failureKind: r.failure_kind, surcharge: r.surcharge ?? 0, surchargeRequestId: r.surcharge_request_id ?? null,
  });
  const now = () => new Date().toISOString();

  return {
    /** Runs `work` so that everything it writes is kept together, or, if it throws, none of it is. */
    transaction<T>(work: () => T): T {
      return db.transaction(work)();
    },
    getMeta(key: string): string | null {
      const r = db.query("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | null;
      return r ? r.value : null;
    },
    setMeta(key: string, value: string) {
      db.query("INSERT INTO meta VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
    },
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
    deleteCheckout(id: string): boolean {
      return db.query("DELETE FROM checkouts WHERE id = ?").run(id).changes > 0;
    },
    listCheckouts(): CheckoutRow[] {
      return db.query("SELECT * FROM checkouts ORDER BY created_at DESC").all().map(toCheckout);
    },
    /** False when this attempt already has a payment. Any other constraint failure throws. */
    insertPayment(p: NewPayment): boolean {
      const r = db.query(`INSERT INTO payments
        (id, checkout_id, attempt_id, amount, card_brand, card_last4, totals, snapshot, surcharge, surcharge_request_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(attempt_id) DO NOTHING`)
        .run(p.id, p.checkoutId, p.attemptId, p.amount, p.cardBrand, p.cardLast4,
          p.totals ? JSON.stringify(p.totals) : null, p.snapshot ? JSON.stringify(p.snapshot) : null,
          p.surcharge ?? 0, p.surchargeRequestId ?? null, now());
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
