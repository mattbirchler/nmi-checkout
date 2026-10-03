import { parseConfig, type CheckoutConfig } from "../shared/config";
import { toPublicCheckout, type PayResponse, type PublicCheckout, type Receipt, type SavedCard } from "../shared/public";
import { z } from "zod";
import { AmountError, computeTotals } from "../shared/amount";
import { newId, type Db, type ReceiptSnapshot } from "./db";
import type { Gateway, VaultCustomer } from "./gateway";
import type { Keys } from "./env";
import { parsedTemplates } from "../shared/templates";
import { handlePay, receiptSnapshot, serverSurcharge } from "./pay";
import { cachedAccountLookup, type AccountSurcharge, type SurchargeClient } from "./surcharge";
import { BUILDER_LOCAL_ONLY } from "../shared/access";
import { customerIp, isLoopback } from "./client";
import { createRateLimiter, type RateLimiter } from "./rateLimit";
import { cachedVaultLookup, type VaultLookup } from "./vaultCache";

/** The part of Bun's server a route needs: the address a request's connection came from. */
export type Peer = { requestIP(req: Request): { address: string } | null };

export type Deps = {
  db: Db; gateway: Gateway; surcharge: SurchargeClient; keysFor: (mode: "test" | "live") => Keys | null;
  /** How long a surcharge quote may take before it counts as no surcharge. Left out, the pay code's own limit applies. */
  surchargeLimitMs?: number;
  /** The address a request came from, or null when it cannot be told. Left out, the server's own reading of the connection. */
  clientAddress?: (req: Request, server: Peer) => string | null;
  /** Serve the builder's routes to callers on the network as well as to this machine. Off unless set. */
  allowRemoteBuilder?: boolean;
  /** The limits on the customer routes that use the merchant's keys. Left out, PAY_PER_MINUTE and QUOTES_PER_MINUTE. */
  limits?: { pay: RateLimiter; quote: RateLimiter };
  /** The remembered vault lookups behind the checkout page's saved card. Left out, a cache of one minute. */
  vaultLookup?: VaultLookup;
  /** How long the checkout page waits for its saved card before it loads without one. */
  savedCardLimitMs?: number;
  /** Where a phone on the same network finds this server, or null. Left out, there is none. See lanOrigin.ts. */
  lanOrigin?: () => string | null;
  /** The clock, in milliseconds. A test sets it to move time. */
  now?: () => number;
};

export const PAY_PER_MINUTE = 10;
export const QUOTES_PER_MINUTE = 30;
/** The checkout page should not wait on the gateway for a saved card: after this it loads with new card entry. */
const SAVED_CARD_LIMIT_MS = 2_000;
const TOO_MANY = "Too many attempts. Wait a minute and try again.";

type Req = Request & { params: Record<string, string> };
const notFound = () => Response.json({ error: "Not found" }, { status: 404 });
const builderOnly = () => Response.json({ error: BUILDER_LOCAL_ONLY }, { status: 403 });

/**
  What the server answers when a route throws: a plain sentence and nothing of the error, which could name files
  or carry details of a request. The error itself is logged here, on the server. Without this handler Bun's
  development mode answers with a page that shows the source around the throw.
*/
export function serverError(error: unknown): Response {
  console.error(`[server] a request failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  return Response.json({ error: "Something went wrong." }, { status: 500 });
}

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

const required = (message: string, max: number) =>
  z.string({ invalid_type_error: message, required_error: message }).trim().min(1, message).max(max);
/**
  What a surcharge quote depends on: where the customer is, the amount when they choose it, and the card. The
  address limits are the pay schema's. `card` says which card is being paid with: the saved one (the default, as
  before a typed card could be quoted) is quoted on the BIN in the vault and `bin` is ignored; a new one is quoted
  on `bin`, the first 6 to 8 digits of the number as Collect.js reports them.
*/
const surchargeQuoteSchema = z.object({
  billing: z.object({
    address1: required("Enter a street address", 100), city: required("Enter a city", 60),
    state: required("Choose a state", 40), zip: required("Enter a ZIP code", 20),
  }),
  customAmount: z.number().optional(),
  card: z.enum(["saved", "new"]).default("saved"),
  bin: z.string().regex(/^\d{6,8}$/).optional(),
});
const NO_QUOTE = { surcharge: 0, percent: null, reason: "unavailable" };

export function createRoutes(deps: Deps) {
  const { db, gateway, keysFor } = deps;
  const now = deps.now ?? Date.now;
  const clientAddress = deps.clientAddress ?? ((req: Request, server: Peer) => server.requestIP(req)?.address ?? null);
  const limits = deps.limits ?? {
    pay: createRateLimiter({ limit: PAY_PER_MINUTE, windowMs: 60_000, now }),
    quote: createRateLimiter({ limit: QUOTES_PER_MINUTE, windowMs: 60_000, now }),
  };
  // One cache per set of routes, like the account lookup below.
  const lookUpVault = deps.vaultLookup ?? cachedVaultLookup((key, vaultId) => gateway.getVaultCustomer(key, vaultId), now);
  const savedCardLimitMs = deps.savedCardLimitMs ?? SAVED_CARD_LIMIT_MS;

  /**
    Wraps a merchant route (the builder and everything it calls) so it answers only this machine. The server
    listens on every interface so a phone can open a checkout link, and without this the same link would open
    the builder. The decision is made on the connection's own address, never on a header.
  */
  const merchant = <R extends Request>(handler: (req: R, server: Peer) => Response | Promise<Response>) =>
    (req: R, server: Peer): Response | Promise<Response> =>
      deps.allowRemoteBuilder || isLoopback(clientAddress(req, server)) ? handler(req, server) : builderOnly();

  /** Whether this caller may use a limited customer route on this checkout once more. Counted per checkout and address. */
  const within = (limiter: RateLimiter, req: Req, server: Peer) =>
    limiter.allow(`${req.params.id}|${clientAddress(req, server) ?? "unknown"}`);
  const view = (req: Request, id: string, config: CheckoutConfig) =>
    ({ id, url: `${new URL(req.url).origin}/c/${id}`, config });

  const templates = parsedTemplates();

  /**
    The vault record behind the checkout's vault ID, BIN included. For the server's own use: nothing sends this
    out as it is. Null without a vault ID, without keys for the checkout's mode, or when the gateway has no such
    customer. `remembered` answers from the minute-long cache, which is what the customer routes use; the builder
    asks afresh. Throws when the gateway cannot be reached.
  */
  async function vaultCardFor(config: CheckoutConfig, remembered = false): Promise<(VaultCustomer & { last4: string }) | null> {
    const keys = keysFor(config.mode);
    if (!keys || !config.customer.vaultId) return null;
    const c = remembered
      ? await lookUpVault(config.mode, keys.securityKey, config.customer.vaultId)
      : await gateway.getVaultCustomer(keys.securityKey, config.customer.vaultId);
    return c?.last4 ? { ...c, last4: c.last4 } : null;
  }

  /** That card as the customer is shown it: brand, last four and expiry. The vault ID and the BIN stay here. */
  async function savedCardFor(config: CheckoutConfig, remembered = false): Promise<SavedCard | null> {
    const c = await vaultCardFor(config, remembered);
    return c ? { brand: c.brand, last4: c.last4, exp: c.exp } : null;
  }

  /**
    The saved card for the checkout page. The page must load whatever the gateway does, so a lookup that fails,
    or has not answered within `savedCardLimitMs`, is no saved card: the customer types a card instead. A slow
    lookup keeps running and is remembered for the next load.
  */
  async function savedCardForPage(id: string, config: CheckoutConfig): Promise<SavedCard | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), savedCardLimitMs); });
      return await Promise.race([savedCardFor(config, true), late]);
    } catch (e) {
      // The error's name only, as on the saved card route: its message could carry the security key.
      console.error(`[public] ${id} saved card lookup failed: ${e instanceof Error ? e.name : "unknown error"}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  // One cache per set of routes, so each server (and each test server) starts with nothing remembered.
  const lookUpAccount = cachedAccountLookup((v4Key) => deps.surcharge.getAccount(v4Key));

  /** The account's surcharge setting for a mode. Null without keys for it, or when the gateway could not be asked. */
  async function accountSurcharge(mode: "test" | "live"): Promise<AccountSurcharge | null> {
    const keys = keysFor(mode);
    return keys ? lookUpAccount(mode, keys.v4Key) : null;
  }

  /**
    The account's setting when a surcharge can apply to this checkout, and null when it cannot. It can only when
    the checkout is live, the merchant switched surcharging on, the charge is not a subscription, and the account
    has it enabled. A failed lookup counts as not enabled, and the gateway is asked only once the rest holds.
  */
  async function surchargingAccount(config: CheckoutConfig): Promise<AccountSurcharge | null> {
    if (config.mode !== "live" || !config.surcharge.enabled || config.charge.type === "subscription") return null;
    const account = await accountSurcharge("live");
    return account?.enabled ? account : null;
  }
  const surchargeApplies = async (config: CheckoutConfig) => (await surchargingAccount(config)) !== null;

  /** What the checkout page is told about surcharging. Non-null only when a surcharge can apply. */
  async function publicSurcharge(config: CheckoutConfig): Promise<PublicCheckout["surcharge"]> {
    const account = await surchargingAccount(config);
    return account ? { displayPercent: account.displayPercent } : null;
  }

  return {
    "/api/health": { GET: () => Response.json({ ok: true }) },

    // Whether each mode has its keys, never the keys themselves, and the server's address on the network.
    "/api/account": {
      // `lanOrigin` is what "Get link" puts in its QR code, so a phone can open a checkout the builder made on localhost.
      GET: merchant(() => Response.json({
        modes: { test: keysFor("test") !== null, live: keysFor("live") !== null }, lanOrigin: deps.lanOrigin?.() ?? null,
      })),
    },

    // For the builder: whether this mode's account can surcharge, and the most it adds. `available` is false
    // when the mode has no keys or the gateway could not be asked.
    "/api/account/surcharge": {
      GET: merchant(async (req: Request) => {
        const modes = new URL(req.url).searchParams.getAll("mode");
        const mode = modes[0];
        if (modes.length !== 1 || (mode !== "test" && mode !== "live"))
          return Response.json({ error: "mode must be test or live" }, { status: 400 });
        const account = await accountSurcharge(mode);
        return Response.json({
          available: account !== null,
          enabled: account?.enabled ?? false,
          displayPercent: account?.enabled ? account.displayPercent : null,
        });
      }),
    },

    "/api/templates": { GET: merchant(() => Response.json({ templates })) },

    "/api/checkouts": {
      GET: merchant((req: Request) => Response.json({
        checkouts: db.listCheckouts().map((c) => ({
          ...view(req, c.id, c.config), createdAt: c.createdAt, updatedAt: c.updatedAt,
        })),
      })),
      POST: merchant(async (req: Request) => {
        const body = await readJson(req);
        if (!body.ok) return Response.json({ error: "Invalid JSON" }, { status: 400 });
        const parsed = parseConfig(body.value);
        if (!parsed.ok) return Response.json({ errors: parsed.errors }, { status: 422 });
        const id = newId("co");
        db.insertCheckout(id, parsed.config);
        return Response.json(view(req, id, parsed.config), { status: 201 });
      }),
    },

    // The full configuration, vault ID included: for the builder. The checkout page reads /public below.
    "/api/checkouts/:id": {
      GET: merchant((req: Req) => {
        const row = db.getCheckout(req.params.id!);
        return row ? Response.json(view(req, row.id, row.config)) : notFound();
      }),
      PATCH: merchant(async (req: Req) => {
        const row = db.getCheckout(req.params.id!);
        if (!row) return notFound();
        const body = await readJson(req);
        if (!body.ok) return Response.json({ error: "Invalid JSON" }, { status: 400 });
        const parsed = parseConfig(deepMerge(row.config, body.value));
        if (!parsed.ok) return Response.json({ errors: parsed.errors }, { status: 422 });
        db.updateCheckout(row.id, parsed.config);
        return Response.json(view(req, row.id, parsed.config));
      }),
      DELETE: merchant((req: Req) => db.deleteCheckout(req.params.id!) ? new Response(null, { status: 204 }) : notFound()),
    },

    // ---- Customer routes: open to any caller that has the checkout's link. ----

    "/api/checkouts/:id/public": {
      GET: async (req: Req) => {
        const row = db.getCheckout(req.params.id!);
        if (!row) return notFound();
        const keys = keysFor(row.config.mode);
        const [savedCard, surcharge] = await Promise.all([savedCardForPage(row.id, row.config), publicSurcharge(row.config)]);
        return Response.json(toPublicCheckout(row.id, row.config, keys?.tokenizationKey ?? null, savedCard, surcharge));
      },
    },

    // For the builder (a merchant route): the card a returning customer would be offered, asked afresh each time.
    // Only what the checkout page itself shows.
    "/api/checkouts/:id/saved-card": {
      GET: merchant(async (req: Req) => {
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
      }),
    },

    "/api/checkouts/:id/pay": {
      POST: async (req: Req, server: Peer) => {
        // Refused before anything is read, stored or sent. The code tells the page to keep its attempt id, so
        // the same payment can be tried again once the minute has passed.
        // Only a checkout that exists is counted: requests for made-up ids get their 404 from handlePay and take
        // no room in the limiter.
        if (db.getCheckout(req.params.id!) && !within(limits.pay, req, server))
          return Response.json({ status: "error", code: "rate_limited", message: TOO_MANY } satisfies PayResponse, { status: 429 });
        const body = await readJson(req);
        if (!body.ok) return Response.json({ error: "Invalid JSON" }, { status: 400 });
        const ip = customerIp(clientAddress(req, server), req.headers.get("x-forwarded-for"));
        const r = await handlePay(deps, req.params.id!, body.value, ip, surchargeApplies, new Date(now()));
        return Response.json(r.body, { status: r.status });
      },
    },

    // For the checkout page: the surcharge the saved card would carry, by the same check the pay route runs.
    // It stores and charges nothing, and answers with the amount, the rate and the reason only.
    "/api/checkouts/:id/surcharge-quote": {
      POST: async (req: Req, server: Peer) => {
        // Each quote is a call to the gateway on the merchant's key. The page reads a refusal as "no quote".
        const row = db.getCheckout(req.params.id!);
        if (!row) return notFound();
        if (!within(limits.quote, req, server)) return Response.json({ status: "error", message: TOO_MANY }, { status: 429 });
        const body = await readJson(req);
        if (!body.ok) return Response.json({ error: "Invalid JSON" }, { status: 400 });
        const parsed = surchargeQuoteSchema.safeParse(body.value);
        if (!parsed.success) {
          const errors = parsed.error.issues.map((i) => ({ field: i.path.join("."), message: i.message }));
          return Response.json({ errors }, { status: 422 });
        }
        const config = row.config;
        // The amount is checked first, so a bad one is refused the same way whether or not surcharging applies.
        let base: number;
        try {
          base = computeTotals(config.charge, parsed.data.customAmount).total;
        } catch (e) {
          if (!(e instanceof AmountError)) throw e;
          return Response.json({ errors: [{ field: "customAmount", message: e.message }] }, { status: 422 });
        }
        const keys = keysFor(config.mode);
        if (!keys || !(await surchargeApplies(config))) return Response.json(NO_QUOTE);

        // A typed card is quoted on the BIN the page sends. The saved card is quoted on the vault's, whatever was sent.
        let bin: string | null = parsed.data.card === "new" ? parsed.data.bin ?? null : null;
        if (parsed.data.card === "saved") {
          try {
            bin = (await vaultCardFor(config, true))?.bin ?? null;
          } catch (e) {
            // The error's name only, as on the saved card route: its message could carry the security key.
            console.error(`[surcharge-quote] ${row.id} saved card lookup failed: ${e instanceof Error ? e.name : "unknown error"}`);
          }
        }
        const quote = await serverSurcharge(
          deps.surcharge, keys.v4Key, { amount: base, bin, billing: parsed.data.billing }, deps.surchargeLimitMs,
        );
        return Response.json({ surcharge: quote.amount, percent: quote.percent, reason: quote.reason });
      },
    },

    "/api/payments/:id/receipt": {
      GET: (req: Req) => {
        const p = db.getPayment(req.params.id!);
        if (!p || p.status !== "paid") return notFound();
        // A row from before receipts were snapshotted falls back to the checkout as it is now, without lines.
        const snapshot = p.snapshot ?? legacySnapshot(db.getCheckout(p.checkoutId)?.config);
        if (!snapshot) return notFound();
        // The stored totals are before any surcharge. A row without them has only the amount to go on.
        const base = p.amount - snapshot.surcharge;
        const totals = p.totals ?? { lines: [], subtotal: base, tax: 0, shipping: 0, total: base };
        const receipt: Receipt = {
          paymentId: p.id, checkoutId: p.checkoutId, mode: snapshot.mode, amount: p.amount,
          cardBrand: p.cardBrand, cardLast4: p.cardLast4, transactionId: p.transactionId, paidAt: p.createdAt,
          headline: snapshot.headline, thankYou: snapshot.thankYou, branding: snapshot.branding,
          lines: totals.lines, subtotal: totals.subtotal, tax: totals.tax, shipping: totals.shipping,
          surcharge: snapshot.surcharge, surchargePercent: snapshot.surchargePercent,
          subscription: snapshot.interval
            ? { interval: snapshot.interval, nextBillingDate: p.nextBillingDate, setupFailed: Boolean(p.subscriptionError) }
            : null,
        };
        return Response.json(receipt);
      },
    },
  };
}
