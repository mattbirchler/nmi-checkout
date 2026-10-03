import { parseConfig, type CheckoutConfig } from "../shared/config";
import { computeTotals } from "../shared/amount";
import { toPublicCheckout, type Receipt, type SavedCard } from "../shared/public";
import { newId, type Db } from "./db";
import type { Gateway } from "./gateway";
import type { Keys } from "./env";
import { handlePay } from "./pay";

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

export function createRoutes(deps: Deps) {
  const { db, gateway, keysFor } = deps;
  const view = (req: Request, id: string, config: CheckoutConfig) =>
    ({ id, url: `${new URL(req.url).origin}/c/${id}`, config });

  return {
    "/api/health": { GET: () => Response.json({ ok: true }) },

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
        const row = p && p.status === "paid" ? db.getCheckout(p.checkoutId) : null;
        if (!p || !row) return notFound();
        const { charge, content, branding, mode } = row.config;
        const receipt: Receipt = {
          paymentId: p.id, mode, amount: p.amount,
          cardBrand: p.cardBrand, cardLast4: p.cardLast4, transactionId: p.transactionId, paidAt: p.createdAt,
          headline: content.headline, thankYou: content.thankYou, branding,
          lines: computeTotals(charge, charge.type === "custom" ? p.amount : undefined).lines,
          subscription: charge.type === "subscription"
            ? { interval: charge.interval, nextBillingDate: p.nextBillingDate, setupFailed: Boolean(p.subscriptionError) }
            : null,
        };
        return Response.json(receipt);
      },
    },
  };
}
