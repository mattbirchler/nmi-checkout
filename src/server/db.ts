import { Database } from "bun:sqlite";
import { checkoutConfigSchema, type CheckoutConfig } from "../shared/config";
import type { Totals } from "../shared/amount";
import { portalConfigSchema, type Ended, type PortalConfig } from "../shared/portal";

/** The workspace of a server on someone's own computer: one builder, one set of checkouts, no sign-in. */
export const LOCAL_WORKSPACE = "local";
export type CheckoutRow = { id: string; config: CheckoutConfig; createdAt: string; updatedAt: string; workspaceId: string };
/** `keys` is the workspace's gateway keys as sealed by the secret box, or "" when it has none. */
export type WorkspaceRow = { id: string; keys: string; createdAt: string };
export type PaymentStatus = "pending" | "paid" | "failed" | "unknown";
/** What a receipt shows from the checkout's configuration, as it was when the payment was made. */
export type ReceiptSnapshot = {
  headline: string; thankYou: string; branding: CheckoutConfig["branding"]; mode: CheckoutConfig["mode"];
  interval: "week" | "month" | "year" | null;
  /** In cents, and zero on a snapshot stored before surcharging. The percent is the quoted rate, as 2.49 for 2.49%. */
  surcharge: number; surchargePercent: number | null;
  /** The merchant's success link as it was when the payment was made. Missing on a snapshot stored before there were any. */
  successUrl?: string | null;
  /** The references the customer typed, when the checkout asked for them. */
  poNumber?: string; orderId?: string;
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
export type PortalRow = { id: string; config: PortalConfig; createdAt: string; updatedAt: string; workspaceId: string };
/**
  A subscriber's way in. `sealedToken` is kept only for a link a checkout made, so its receipt can show the link
  again. `ended` is what was true when the subscriber cancelled through the portal.
*/
export type LinkRow = {
  id: string; portalId: string; subscriptionId: string; createdAt: string;
  expiresAt: string | null; revokedAt: string | null; ended: Ended | null; paymentId: string | null; sealedToken: string | null;
};
type PaymentPatch = Partial<Omit<PaymentRow, "id" | "checkoutId" | "attemptId" | "createdAt" | "totals" | "snapshot" | "surcharge" | "surchargeRequestId">>;
export type NewPayment = Pick<PaymentRow, "id" | "checkoutId" | "attemptId" | "amount" | "cardBrand" | "cardLast4" | "totals" | "snapshot">
  & Partial<Pick<PaymentRow, "surcharge" | "surchargeRequestId">>;

/**
  A checkout as it was stored, with every setting added since given its default. A checkout saved by an older
  version has no entry for the newer ones, and the rest of the server reads them as if they were always there.
  One the schema no longer accepts is handed back as stored, so it can still be opened and put right.
*/
function storedConfig(json: string): CheckoutConfig {
  const stored = JSON.parse(json);
  const parsed = checkoutConfigSchema.safeParse(stored);
  return parsed.success ? parsed.data : stored;
}

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
export function newId(prefix: "co" | "pay" | "cv" | "ws" | "po" | "ml"): string {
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
  checkouts: { workspace_id: `TEXT NOT NULL DEFAULT '${LOCAL_WORKSPACE}'` },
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
    id TEXT PRIMARY KEY, config TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    workspace_id TEXT NOT NULL DEFAULT '${LOCAL_WORKSPACE}')`);
  // Whose checkouts are whose. A hosted workspace is found by the hash of the token in its browser's cookie.
  db.run(`CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY, token_hash TEXT UNIQUE, keys TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)`);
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
  db.run(`CREATE TABLE IF NOT EXISTS portals (
    id TEXT PRIMARY KEY, config TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, workspace_id TEXT NOT NULL)`);
  db.run(`CREATE TABLE IF NOT EXISTS portal_links (
    id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, portal_id TEXT NOT NULL, subscription_id TEXT NOT NULL,
    created_at TEXT NOT NULL, expires_at TEXT, revoked_at TEXT, ended TEXT, payment_id TEXT, sealed_token TEXT)`);
  addMissingColumns(db);

  const toCheckout = (r: any): CheckoutRow => ({
    id: r.id, config: storedConfig(r.config), createdAt: r.created_at, updatedAt: r.updated_at, workspaceId: r.workspace_id,
  });
  // Read the way a checkout is: through its schema, so a setting added later has its default.
  const toPortal = (r: any): PortalRow => {
    const stored = JSON.parse(r.config);
    const parsed = portalConfigSchema.safeParse(stored);
    return { id: r.id, config: parsed.success ? parsed.data : stored, createdAt: r.created_at, updatedAt: r.updated_at, workspaceId: r.workspace_id };
  };
  const toLink = (r: any): LinkRow => ({
    id: r.id, portalId: r.portal_id, subscriptionId: r.subscription_id, createdAt: r.created_at,
    expiresAt: r.expires_at, revokedAt: r.revoked_at, ended: r.ended ? JSON.parse(r.ended) : null,
    paymentId: r.payment_id, sealedToken: r.sealed_token,
  });
  const toWorkspace = (r: any): WorkspaceRow => ({ id: r.id, keys: r.keys, createdAt: r.created_at });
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
    insertCheckout(id: string, config: CheckoutConfig, workspaceId: string = LOCAL_WORKSPACE) {
      db.query("INSERT INTO checkouts (id, config, created_at, updated_at, workspace_id) VALUES (?, ?, ?, ?, ?)")
        .run(id, JSON.stringify(config), now(), now(), workspaceId);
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
    listCheckouts(workspaceId: string = LOCAL_WORKSPACE): CheckoutRow[] {
      return db.query("SELECT * FROM checkouts WHERE workspace_id = ? ORDER BY created_at DESC").all(workspaceId).map(toCheckout);
    },
    countCheckouts(workspaceId: string): number {
      return (db.query("SELECT COUNT(*) AS n FROM checkouts WHERE workspace_id = ?").get(workspaceId) as { n: number }).n;
    },
    insertPortal(id: string, config: PortalConfig, workspaceId: string) {
      db.query("INSERT INTO portals (id, config, created_at, updated_at, workspace_id) VALUES (?, ?, ?, ?, ?)")
        .run(id, JSON.stringify(config), now(), now(), workspaceId);
    },
    getPortal(id: string): PortalRow | null {
      const r = db.query("SELECT * FROM portals WHERE id = ?").get(id);
      return r ? toPortal(r) : null;
    },
    updatePortal(id: string, config: PortalConfig): boolean {
      return db.query("UPDATE portals SET config = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(config), now(), id).changes > 0;
    },
    /** The portal goes. Its links stay as rows and open nothing, since there is no portal to show them in. */
    deletePortal(id: string): boolean {
      return db.query("DELETE FROM portals WHERE id = ?").run(id).changes > 0;
    },
    listPortals(workspaceId: string): PortalRow[] {
      return db.query("SELECT * FROM portals WHERE workspace_id = ? ORDER BY created_at DESC").all(workspaceId).map(toPortal);
    },
    insertLink(l: { id: string; tokenHash: string; portalId: string; subscriptionId: string; createdAt: string; expiresAt: string | null; paymentId: string | null; sealedToken: string | null }) {
      db.query(`INSERT INTO portal_links (id, token_hash, portal_id, subscription_id, created_at, expires_at, payment_id, sealed_token)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(l.id, l.tokenHash, l.portalId, l.subscriptionId, l.createdAt, l.expiresAt, l.paymentId, l.sealedToken);
    },
    getLinkByHash(tokenHash: string): LinkRow | null {
      const r = db.query("SELECT * FROM portal_links WHERE token_hash = ?").get(tokenHash);
      return r ? toLink(r) : null;
    },
    getLink(id: string): LinkRow | null {
      const r = db.query("SELECT * FROM portal_links WHERE id = ?").get(id);
      return r ? toLink(r) : null;
    },
    /** Whether one of this workspace's own checkouts started the subscription. */
    startedSubscription(workspaceId: string, subscriptionId: string): boolean {
      return db.query(`SELECT 1 FROM payments p JOIN checkouts c ON c.id = p.checkout_id
        WHERE p.subscription_id = ? AND c.workspace_id = ? LIMIT 1`).get(subscriptionId, workspaceId) !== null;
    },
    getLinkByPayment(paymentId: string): LinkRow | null {
      const r = db.query("SELECT * FROM portal_links WHERE payment_id = ?").get(paymentId);
      return r ? toLink(r) : null;
    },
    listLinks(portalId: string): LinkRow[] {
      return db.query("SELECT * FROM portal_links WHERE portal_id = ? ORDER BY created_at DESC").all(portalId).map(toLink);
    },
    revokeLink(id: string, at: string): boolean {
      return db.query("UPDATE portal_links SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(at, id).changes > 0;
    },
    endLink(id: string, ended: Ended) {
      db.query("UPDATE portal_links SET ended = ? WHERE id = ?").run(JSON.stringify(ended), id);
    },
    /** `tokenHash` is null for a workspace that no cookie leads to: the local one. */
    insertWorkspace(id: string, tokenHash: string | null) {
      db.query("INSERT INTO workspaces (id, token_hash, created_at) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING").run(id, tokenHash, now());
    },
    countWorkspaces(): number {
      return (db.query("SELECT COUNT(*) AS n FROM workspaces").get() as { n: number }).n;
    },
    getWorkspace(id: string): WorkspaceRow | null {
      const r = db.query("SELECT * FROM workspaces WHERE id = ?").get(id);
      return r ? toWorkspace(r) : null;
    },
    getWorkspaceByTokenHash(tokenHash: string): WorkspaceRow | null {
      const r = db.query("SELECT * FROM workspaces WHERE token_hash = ?").get(tokenHash);
      return r ? toWorkspace(r) : null;
    },
    setWorkspaceKeys(id: string, keys: string) {
      db.query("UPDATE workspaces SET keys = ? WHERE id = ?").run(keys, id);
    },
    /** The workspace and its checkouts. Payments stay, so a receipt already handed out still opens. */
    deleteWorkspace(id: string) {
      db.transaction(() => {
        db.query("DELETE FROM checkouts WHERE workspace_id = ?").run(id);
        db.query("DELETE FROM portals WHERE workspace_id = ?").run(id);
        db.query("DELETE FROM workspaces WHERE id = ?").run(id);
      })();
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
