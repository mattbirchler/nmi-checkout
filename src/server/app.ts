import { parseConfig, type CheckoutConfig } from "../shared/config";
import { toPublicCheckout, type Receipt, type SavedCard } from "../shared/public";
import { newId, type Db, type ReceiptSnapshot } from "./db";
import type { Gateway } from "./gateway";
import type { Keys } from "./env";
import { parsedTemplates } from "../shared/templates";
import { handlePay, receiptSnapshot } from "./pay";

export type Deps = { db: Db; gateway: Gateway; keysFor: (mode: "test" | "live") => Keys | null };

type Req = Request & { params: Record<string, string> };
const notFound = () => Response.json({ error: "Not found" }, { status: 404 });

async function readJson(req: Request): Promise<{ ok: true; value: unknown } | { ok: false }> {
  try { return { ok: true, value: await req.json() }; } catch { return { ok: false }; }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function deepMerge(base: unknown, patch: unknown): unknown {
  if (!isObject(base) || !isObject(patch)) return patch;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) out[k] = deepMerge(base[k], v);
  return out;
}

const legacySnapshot = (config: CheckoutConfig | undefined): ReceiptSnapshot | null =>
  config ? receiptSnapshot(config) : null;

export function createRoutes(deps: Deps) {
  const { db, gateway, keysFor } = deps;
  const view = (req: Request, id: string, config: CheckoutConfig) =>
    ({ id, url: `${new URL(req.url).origin}/c/${id}`, config });

  const templates = parsedTemplates();

  /**
    The card saved under the checkout's vault ID, as the customer is shown it: brand, last four and expiry.
    Null without a vault ID, without keys for the checkout's mode, or when the gateway has no such customer.
    The vault ID and the BIN stay here.
  */
  async function savedCardFor(config: CheckoutConfig): Promise<SavedCard | null> {
    const keys = keysFor(config.mode);
    if (!keys || !config.customer.vaultId) return null;
    const c = await gateway.getVaultCustomer(keys.securityKey, config.customer.vaultId);
    return c?.last4 ? { brand: c.brand, last4: c.last4, exp: c.exp } : null;
  }

  return {
    "/api/health": { GET: () => Response.json({ ok: true }) },

    // Only whether each mode has its keys, never the keys themselves.
    "/api/account": {
      GET: () => Response.json({ modes: { test: keysFor("test") !== null, live: keysFor("live") !== null } }),
    },

    "/api/templates": { GET: () => Response.json({ templates }) },

    "/api/checkouts": {
      GET: (req: Request) => Response.json({
        checkouts: db.listCheckouts().map((c) => ({
          ...view(req, c.id, c.config), createdAt: c.createdAt, updatedAt: c.updatedAt,
        })),
      }),
      POST: async (req: Request) => {
        const body = await readJson(req);
        if (!body.ok) return Response.json({ error: "Invalid JSON" }, { status: 400 });
        const parsed = parseConfig(body.value);
        if (!parsed.ok) return Response.json({ errors: parsed.errors }, { status: 422 });
        const id = newId("co");
        db.insertCheckout(id, parsed.config);
        return Response.json(view(req, id, parsed.config), { status: 201 });
      },
    },

    "/api/checkouts/:id": {
      GET: (req: Req) => {
        const row = db.getCheckout(req.params.id!);
        return row ? Response.json(view(req, row.id, row.config)) : notFound();
      },
      PATCH: async (req: Req) => {
        const row = db.getCheckout(req.params.id!);
        if (!row) return notFound();
        const body = await readJson(req);
        if (!body.ok) return Response.json({ error: "Invalid JSON" }, { status: 400 });
        const parsed = parseConfig(deepMerge(row.config, body.value));
        if (!parsed.ok) return Response.json({ errors: parsed.errors }, { status: 422 });
        db.updateCheckout(row.id, parsed.config);
        return Response.json(view(req, row.id, parsed.config));
      },
      DELETE: (req: Req) => db.deleteCheckout(req.params.id!) ? new Response(null, { status: 204 }) : notFound(),
    },

    "/api/checkouts/:id/public": {
      GET: async (req: Req) => {
        const row = db.getCheckout(req.params.id!);
        if (!row) return notFound();
        const keys = keysFor(row.config.mode);
        const savedCard = await savedCardFor(row.config);
        return Response.json(toPublicCheckout(row.id, row.config, keys?.tokenizationKey ?? null, savedCard));
      },
    },

    // For the builder: the card a returning customer would be offered. Only what the checkout page itself shows.
    "/api/checkouts/:id/saved-card": {
      GET: async (req: Req) => {
        const row = db.getCheckout(req.params.id!);
        if (!row) return notFound();
        let savedCard: SavedCard | null = null;
        try {
          savedCard = await savedCardFor(row.config);
        } catch (e) {
          // The error's name only. Its message could carry details of the request, and the request holds the security key.
          console.error(`[saved-card] ${row.id} lookup failed: ${e instanceof Error ? e.name : "unknown error"}`);
        }
        return Response.json({ savedCard });
      },
    },

    "/api/checkouts/:id/pay": {
      POST: async (req: Req) => {
        const body = await readJson(req);
        if (!body.ok) return Response.json({ error: "Invalid JSON" }, { status: 400 });
        const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
        const r = await handlePay(deps, req.params.id!, body.value, ip);
        return Response.json(r.body, { status: r.status });
      },
    },

    "/api/payments/:id/receipt": {
      GET: (req: Req) => {
        const p = db.getPayment(req.params.id!);
        if (!p || p.status !== "paid") return notFound();
        // A row from before receipts were snapshotted falls back to the checkout as it is now, without lines.
        const snapshot = p.snapshot ?? legacySnapshot(db.getCheckout(p.checkoutId)?.config);
        if (!snapshot) return notFound();
        const totals = p.totals ?? { lines: [], subtotal: p.amount, tax: 0, shipping: 0, total: p.amount };
        const receipt: Receipt = {
          paymentId: p.id, checkoutId: p.checkoutId, mode: snapshot.mode, amount: p.amount,
          cardBrand: p.cardBrand, cardLast4: p.cardLast4, transactionId: p.transactionId, paidAt: p.createdAt,
          headline: snapshot.headline, thankYou: snapshot.thankYou, branding: snapshot.branding,
          lines: totals.lines, subtotal: totals.subtotal, tax: totals.tax, shipping: totals.shipping,
          subscription: snapshot.interval
            ? { interval: snapshot.interval, nextBillingDate: p.nextBillingDate, setupFailed: Boolean(p.subscriptionError) }
            : null,
        };
        return Response.json(receipt);
      },
    },
  };
}
