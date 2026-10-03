import { parseConfig, type CheckoutConfig } from "../shared/config";
import { toPublicCheckout, type Receipt, type SavedCard } from "../shared/public";
import { newId, type Db, type ReceiptSnapshot } from "./db";
import type { Gateway } from "./gateway";
import type { Keys } from "./env";
import { TEMPLATES } from "../shared/templates";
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

/** The templates with every default filled in, as the builder needs them. */
function parsedTemplates() {
  return TEMPLATES.map((t) => {
    const parsed = parseConfig({ ...(t.config as object), name: t.label });
    if (!parsed.ok) throw new Error(`Template ${t.key} is invalid: ${JSON.stringify(parsed.errors)}`);
    return { key: t.key, label: t.label, description: t.description, config: parsed.config };
  });
}

export function createRoutes(deps: Deps) {
  const { db, gateway, keysFor } = deps;
  const view = (req: Request, id: string, config: CheckoutConfig) =>
    ({ id, url: `${new URL(req.url).origin}/c/${id}`, config });

  const templates = parsedTemplates();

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
        let savedCard: SavedCard | null = null;
        if (keys && row.config.customer.vaultId) {
          const c = await gateway.getVaultCustomer(keys.securityKey, row.config.customer.vaultId);
          if (c?.last4) savedCard = { brand: c.brand, last4: c.last4, exp: c.exp };
        }
        return Response.json(toPublicCheckout(row.id, row.config, keys?.tokenizationKey ?? null, savedCard));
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
