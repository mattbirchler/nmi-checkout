import { parseConfig, type CheckoutConfig } from "../shared/config";
import { toPublicCheckout, type PayResponse, type PublicCheckout, type Receipt, type SavedCard } from "../shared/public";
import { z } from "zod";
import { AmountError, computeTotals } from "../shared/amount";
import { LOCAL_WORKSPACE, newId, type CheckoutRow, type Db, type PortalRow, type ReceiptSnapshot } from "./db";
import type { Gateway, VaultCustomer } from "./gateway";
import type { Keys } from "./env";
import { parsedTemplates } from "../shared/templates";
import { handlePay, receiptSnapshot, serverSurcharge } from "./pay";
import { cachedAccountLookup, type AccountSurcharge, type SurchargeClient } from "./surcharge";
import { BUILDER_LOCAL_ONLY, KEYS_REQUIRED } from "../shared/access";
import { createSecretBox, type SecretBox } from "./secretBox";
import { createLinks } from "./portalLinks";
import { createManage } from "./manage";
import { parsePortal, type PortalConfig } from "../shared/portal";
import { createWorkspaces, type KeySummary, type Mode, type Workspaces } from "./workspaces";
import { seedWorkspace } from "./seed";
import { GatewayUnreachable } from "./gateway";
import { customerIp, isLoopback, looksLikeAddress } from "./client";
import { createRateLimiter, type RateLimiter } from "./rateLimit";
import { cachedVaultLookup, type VaultLookup } from "./vaultCache";
import { cachedProducts } from "./productCache";
import { fillLinkedItems, needsProducts } from "./linkedItems";
import { hasLinkedItems, linkItems, type Product } from "../shared/products";

/** The part of Bun's server a route needs: the address a request's connection came from. */
export type Peer = { requestIP(req: Request): { address: string } | null };

export type Deps = {
  /**
    `keysFor` is the keys in the server's own environment. A local server falls back to them for both modes. A
    hosted one shares only the test account with its visitors, and never the live one.
  */
  db: Db; gateway: Gateway; surcharge: SurchargeClient; keysFor: (mode: "test" | "live") => Keys | null;
  /** The keys people saved, by workspace. Left out, a store over `db` that nothing else can read. */
  workspaces?: Workspaces;
  /** Seals what must be read back later: saved keys, and the link a receipt shows. Left out, one nothing else can open. */
  secretBox?: SecretBox;
  /**
    Set when the server is on the public internet, with the origin people reach it at. Each browser then has
    its own workspace (checkouts and any keys it saved, found by a cookie), and of the environment's keys only
    the test account's are used, as the account every visitor starts on. Left
    out, the server is someone's own computer. `clientIpHeader` names the header in which the host's proxy
    gives the caller's address. Set it only when a proxy that overwrites that header is the only way in:
    anyone who can reach the server directly could otherwise write their own address.
  */
  hosted?: { origin: string; clientIpHeader?: string | null };
  /** How long a surcharge quote may take before it counts as no surcharge. Left out, the pay code's own limit applies. */
  surchargeLimitMs?: number;
  /** The address a request came from, or null when it cannot be told. Left out, the server's own reading of the connection. */
  clientAddress?: (req: Request, server: Peer) => string | null;
  /** Serve the builder's routes to callers on the network as well as to this machine. Off unless set. */
  allowRemoteBuilder?: boolean;
  /** The limits on the customer routes that use the merchant's keys. Left out, PAY_PER_MINUTE and QUOTES_PER_MINUTE. */
  limits?: { pay: RateLimiter; quote: RateLimiter; keys?: RateLimiter; manage?: RateLimiter; links?: RateLimiter };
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
/** A subscriber's page reads on load and after each change. Enough for a person, too few to guess a link. */
export const MANAGE_PER_MINUTE = 30;
/** Each link made is a call to the gateway and a row kept. Plenty for a builder, and for an integrator's server trying it out. */
export const LINKS_PER_MINUTE = 60;
/** Each save of a security key is a call to the gateway, and on a hosted server the first one makes a workspace. */
export const KEY_SAVES_PER_MINUTE = 10;
/** The most checkouts one hosted workspace may hold. */
export const HOSTED_CHECKOUT_LIMIT = 200;
/** The most workspaces a hosted server makes. Past it, new visitors are told the server is full. */
export const HOSTED_WORKSPACE_LIMIT = 2000;
export const WORKSPACE_COOKIE = "nmi_ws";
/** The names a browser on the server's own machine reaches a local builder by. */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** The checkout page should not wait on the gateway for a saved card: after this it loads with new card entry. */
const SAVED_CARD_LIMIT_MS = 2_000;
/** Nor for Product Manager: after this a page with linked items loads with the prices they were saved with. */
const PRODUCTS_LIMIT_MS = 2_000;
const PRODUCTS_UNREACHABLE = "Product Manager could not be reached. Try again in a moment.";
const TOO_MANY = "Too many attempts. Wait a minute and try again.";

type Req = Request & { params: Record<string, string> };
/** A checkout's configuration with the workspace whose keys it is charged with. */
type Owned = { config: CheckoutConfig; workspaceId: string };
const notFound = () => Response.json({ error: "Not found" }, { status: 404 });
const builderOnly = () => Response.json({ error: BUILDER_LOCAL_ONLY }, { status: 403 });
const keysRequired = () => Response.json({ error: KEYS_REQUIRED }, { status: 401 });

function cookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

const key = (message: string) => z.string({ invalid_type_error: message }).trim().max(200, "This is too long to be a key").optional();
/** A mode's keys as the builder sends them. A field left out (or, for the two required ones, left empty) keeps what is saved. */
const keysSchema = z.object({
  securityKey: key("Enter the security key"), tokenizationKey: key("Enter the tokenization key"), v4Key: key("Enter the v4 API key"),
});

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
  on `bin`, the first 6 to 8 digits of the number as the payment component reports them.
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
  const hosted = deps.hosted ?? null;
  // Behind the host's proxy every connection comes from the proxy, which names the real caller in its header.
  // A value that is not an address is not believed, and the connection's own is used.
  const clientAddress = deps.clientAddress ?? ((req: Request, server: Peer) => {
    const named = hosted?.clientIpHeader ? req.headers.get(hosted.clientIpHeader)?.trim() : null;
    return looksLikeAddress(named) ? named : server.requestIP(req)?.address ?? null;
  });
  const limits = deps.limits ?? {
    pay: createRateLimiter({ limit: PAY_PER_MINUTE, windowMs: 60_000, now }),
    quote: createRateLimiter({ limit: QUOTES_PER_MINUTE, windowMs: 60_000, now }),
  };
  const keyLimit = limits.keys ?? createRateLimiter({ limit: KEY_SAVES_PER_MINUTE, windowMs: 60_000, now });
  const box = deps.secretBox ?? createSecretBox(crypto.randomUUID());
  const workspaces = deps.workspaces ?? createWorkspaces(db, box);
  const links = createLinks(db, box, now);
  /**
    The environment's keys as far as this server lends them out. A hosted server lends its test account to every
    visitor, so they can try the builder without keys of their own, and never its live account: real money only
    ever moves on keys a visitor entered themselves.
  */
  const sharedKeys = (mode: Mode): Keys | null => hosted && mode === "live" ? null : keysFor(mode);
  /** The keys a workspace's checkouts are charged with: the ones it saved, or else the ones the server lends. */
  const keysOf = (workspaceId: string, mode: Mode): Keys | null => workspaces.keysFor(workspaceId, mode) ?? sharedKeys(mode);
  const startLimit = createRateLimiter({ limit: KEY_SAVES_PER_MINUTE, windowMs: 60_000, now });
  // One cache per set of routes, like the account lookup below.
  const lookUpVault = deps.vaultLookup ?? cachedVaultLookup((key, vaultId) => gateway.getVaultCustomer(key, vaultId), now);
  const savedCardLimitMs = deps.savedCardLimitMs ?? SAVED_CARD_LIMIT_MS;
  const lookUpProducts = cachedProducts((key) => gateway.listProducts(key), now);

  /**
    The account's Product Manager list for a workspace and mode, remembered for a minute. Null without keys for
    the mode, or when the gateway has never been reached for it. Never throws.
  */
  async function productsOf(workspaceId: string, mode: Mode): Promise<Product[] | null> {
    const keys = keysOf(workspaceId, mode);
    // The key is part of the scope, as for the vault: another account's products are never shown for this one.
    return keys ? lookUpProducts(`${workspaceId}:${mode}:${keys.securityKey}`, keys.securityKey) : null;
  }

  /**
    A checkout as its customers are charged: each item linked to Product Manager carries the product's name,
    price and tax as they are now. `limitMs` is how long a page may wait for that before it shows the copy the
    items were saved with. A payment waits for the answer, since the amount it charges must be the current one
    whenever the gateway can say.
  */
  async function current(config: CheckoutConfig, workspaceId: string, limitMs?: number): Promise<CheckoutConfig> {
    if (!hasLinkedItems(config.charge)) return config;
    const asked = productsOf(workspaceId, config.mode);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const products = limitMs === undefined ? await asked
        : await Promise.race([asked, new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), limitMs); })]);
      const charge = linkItems(config.charge, products);
      return charge === config.charge ? config : { ...config, charge };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
    A checkout as the API was sent it, with any item that names only a SKU completed from Product Manager.
    The gateway is asked only when there is such an item: the builder always sends each item whole.
  */
  async function completed(raw: unknown, workspaceId: string): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
    if (!needsProducts(raw)) return { ok: true, value: raw };
    const mode: Mode = (raw as { mode?: unknown }).mode === "live" ? "live" : "test";
    const products = await productsOf(workspaceId, mode);
    if (!products) return { ok: false, response: Response.json({ error: PRODUCTS_UNREACHABLE }, { status: 502 }) };
    const filled = fillLinkedItems(raw, products);
    return filled.ok ? filled : { ok: false, response: Response.json({ errors: filled.errors }, { status: 422 }) };
  }

  /** A checkout may name only a portal of its own workspace and mode. The refusal, or null when it may. */
  const portalRefusal = (config: CheckoutConfig, workspace: string): Response | null => {
    const id = config.manage.portalId;
    if (!id) return null;
    const portal = db.getPortal(id);
    return portal && portal.workspaceId === workspace && portal.config.mode === config.mode ? null
      : Response.json({ errors: [{ field: "manage.portalId", message: "Choose one of your portals" }] }, { status: 422 });
  };

  /**
    Whose builder a request is for, or the refusal it gets. On a local server that is the one local workspace,
    and only for this machine: the server listens on every interface so a phone can open a checkout link, and
    without this the same link would open the builder. That decision is made on the connection's own address,
    never on a header. On a hosted server it is the workspace the browser's cookie opens, and null for a browser
    that has none yet. A request that changes something must also come from this site's own pages.
  */
  function workspaceOf(req: Request, server: Peer): { workspace: string | null } | { refused: Response } {
    const origin = req.headers.get("origin");
    if (req.method !== "GET" && origin && origin !== (hosted?.origin ?? new URL(req.url).origin))
      return { refused: Response.json({ error: "Not allowed from this origin" }, { status: 403 }) };
    if (hosted) return { workspace: workspaces.byToken(cookie(req, WORKSPACE_COOKIE)) };
    if (deps.allowRemoteBuilder) return { workspace: LOCAL_WORKSPACE };
    // The name the browser asked for must be this machine's too. Otherwise a page on another site whose name
    // has been pointed at 127.0.0.1 would reach the builder over a loopback connection, as if it were its own.
    const local = isLoopback(clientAddress(req, server)) && LOCAL_HOSTS.has(new URL(req.url).hostname);
    return local ? { workspace: LOCAL_WORKSPACE } : { refused: builderOnly() };
  }

  /** Wraps a merchant route (the builder and everything it calls) so it is handed the caller's workspace, or never runs. */
  const merchant = <R extends Request>(handler: (req: R, workspace: string, server: Peer) => Response | Promise<Response>) =>
    (req: R, server: Peer): Response | Promise<Response> => {
      const who = workspaceOf(req, server);
      if ("refused" in who) return who.refused;
      return who.workspace ? handler(req, who.workspace, server) : keysRequired();
    };
  /** The same, for the routes a browser needs before it has a workspace: reading the account and saving its first keys. */
  const visitor = <R extends Request>(handler: (req: R, workspace: string | null, server: Peer) => Response | Promise<Response>) =>
    (req: R, server: Peer): Response | Promise<Response> => {
      const who = workspaceOf(req, server);
      return "refused" in who ? who.refused : handler(req, who.workspace, server);
    };
  /** A checkout, for the workspace that owns it. Another workspace's checkout is not there. */
  const owned = (workspace: string, id: string): CheckoutRow | null => {
    const row = db.getCheckout(id);
    return row && row.workspaceId === workspace ? row : null;
  };
  /** A portal, for the workspace that owns it. */
  const ownedPortal = (workspace: string, id: string): PortalRow | null => {
    const row = db.getPortal(id);
    return row && row.workspaceId === workspace ? row : null;
  };
  const portalView = (id: string, config: PortalConfig) => ({ id, config });
  const origin = (req: Request) => hosted?.origin ?? new URL(req.url).origin;
  /** `?mode=` as the builder's lookups take it, or null for anything else. */
  const modeOf = (req: Request): Mode | null => {
    const modes = new URL(req.url).searchParams.getAll("mode");
    return modes.length === 1 && (modes[0] === "test" || modes[0] === "live") ? modes[0] : null;
  };
  const linkSchema = z.object({
    subscriptionId: z.string({ required_error: "Enter a subscription ID", invalid_type_error: "Enter a subscription ID" }).trim().min(1, "Enter a subscription ID").max(40),
    expiresIn: z.number().int().min(60, "A link lasts at least a minute").max(60 * 60 * 24 * 365, "A link lasts at most a year").optional(),
  });

  const summaryOf = (workspace: string | null, mode: Mode): KeySummary | null => workspace ? workspaces.summary(workspace, mode) : null;
  /** What the builder is told about the account: which modes can take payments and what is saved, never a secret key. */
  const account = (workspace: string | null) => {
    const keys = { test: summaryOf(workspace, "test"), live: summaryOf(workspace, "live") };
    const fromEnv = (mode: Mode) => !keys[mode] && sharedKeys(mode) !== null;
    const env = { test: fromEnv("test"), live: fromEnv("live") };
    return {
      // `shared` says a mode has the server's own account to fall back on, whatever is saved over it.
      hosted: hosted !== null, keys, env, shared: { test: sharedKeys("test") !== null, live: sharedKeys("live") !== null },
      modes: { test: keys.test !== null || env.test, live: keys.live !== null || env.live },
      // `lanOrigin` is what "Get link" puts in its QR code, so a phone can open a checkout the builder made on localhost.
      lanOrigin: hosted ? null : deps.lanOrigin?.() ?? null,
    };
  };
  const workspaceCookie = (token: string, maxAge: number) =>
    `${WORKSPACE_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${hosted?.origin.startsWith("https:") ? "; Secure" : ""}`;
  /** A new hosted workspace with its sample checkouts, and the cookie that opens it. Null when the server is full. */
  const startWorkspace = (): { id: string; cookie: string } | null => {
    if (db.countWorkspaces() >= HOSTED_WORKSPACE_LIMIT) return null;
    const made = workspaces.create();
    seedWorkspace(db, made.id);
    return { id: made.id, cookie: workspaceCookie(made.token, 60 * 60 * 24 * 365) };
  };

  /** Whether this caller may use a limited customer route on this checkout once more. Counted per checkout and address. */
  const within = (limiter: RateLimiter, req: Req, server: Peer) =>
    limiter.allow(`${req.params.id}|${clientAddress(req, server) ?? "unknown"}`);
  const view = (req: Request, id: string, config: CheckoutConfig) =>
    ({ id, url: `${hosted?.origin ?? new URL(req.url).origin}/c/${id}`, config });

  const linkLimit = limits.links ?? createRateLimiter({ limit: LINKS_PER_MINUTE, windowMs: 60_000, now });
  /**
    Whether a workspace is working on the account a hosted server lends. Every visitor shares that account, so
    its subscriptions are not one visitor's to list or to hand out links for: only the ones their own checkouts
    started. A workspace on its own keys has the whole of its own account.
  */
  const onLentAccount = (workspace: string, mode: Mode) => !!hosted && !workspaces.keysFor(workspace, mode);
  const manageLimit = limits.manage ?? createRateLimiter({ limit: MANAGE_PER_MINUTE, windowMs: 60_000, now });
  const manage = createManage({ db, gateway, links, keysOf, now });
  /** A subscriber route: limited per link and address, and guesses at tokens share one bucket per address. */
  const subscriber = (run: (token: string, body: unknown) => Promise<{ status: number; body: unknown }>, reads = true) =>
    async (req: Req, server: Peer) => {
      const token = req.params.token!;
      if (!manageLimit.allow(`${manage.limitKey(token)}|${clientAddress(req, server) ?? "unknown"}`))
        return Response.json({ error: TOO_MANY }, { status: 429 });
      let value: unknown = {};
      if (reads) {
        const body = await readJson(req);
        if (!body.ok) return Response.json({ error: "Invalid JSON" }, { status: 400 });
        value = body.value;
      }
      const answer = await run(token, value);
      return Response.json(answer.body, { status: answer.status });
    };

  const templates = parsedTemplates();

  /**
    The vault record behind the checkout's vault ID, BIN included. For the server's own use: nothing sends this
    out as it is. Null without a vault ID, without keys for the checkout's mode, or when the gateway has no such
    customer. `remembered` answers from the minute-long cache, which is what the customer routes use; the builder
    asks afresh. Throws when the gateway cannot be reached.
  */
  async function vaultCardFor({ config, workspaceId }: Owned, remembered = false): Promise<(VaultCustomer & { last4: string }) | null> {
    const keys = keysOf(workspaceId, config.mode);
    if (!keys || !config.customer.vaultId) return null;
    const c = remembered
      // The key is part of the scope, so replacing a workspace's keys does not leave the old account's card showing.
      ? await lookUpVault(`${workspaceId}:${config.mode}:${keys.securityKey}`, keys.securityKey, config.customer.vaultId)
      : await gateway.getVaultCustomer(keys.securityKey, config.customer.vaultId);
    return c?.last4 ? { ...c, last4: c.last4 } : null;
  }

  /** That card as the customer is shown it: brand, last four and expiry. The vault ID and the BIN stay here. */
  async function savedCardFor(row: Owned, remembered = false): Promise<SavedCard | null> {
    const c = await vaultCardFor(row, remembered);
    return c ? { brand: c.brand, last4: c.last4, exp: c.exp } : null;
  }

  /**
    The saved card for the checkout page. The page must load whatever the gateway does, so a lookup that fails,
    or has not answered within `savedCardLimitMs`, is no saved card: the customer types a card instead. A slow
    lookup keeps running and is remembered for the next load.
  */
  async function savedCardForPage(row: CheckoutRow): Promise<SavedCard | null> {
    const id = row.id;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), savedCardLimitMs); });
      return await Promise.race([savedCardFor(row, true), late]);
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
  async function accountSurcharge(workspaceId: string, mode: Mode): Promise<AccountSurcharge | null> {
    const keys = keysOf(workspaceId, mode);
    return keys?.v4Key ? lookUpAccount(mode, keys.v4Key) : null;
  }

  /**
    The account's setting when a surcharge can apply to this checkout, and null when it cannot. It can only when
    the checkout is live, the merchant switched surcharging on, the charge is not a subscription, and the account
    has it enabled. A failed lookup counts as not enabled, and the gateway is asked only once the rest holds.
  */
  async function surchargingAccount({ config, workspaceId }: Owned): Promise<AccountSurcharge | null> {
    if (config.mode !== "live" || !config.surcharge.enabled || config.charge.type === "subscription") return null;
    const account = await accountSurcharge(workspaceId, "live");
    return account?.enabled ? account : null;
  }
  const surchargeApplies = async (row: Owned) => (await surchargingAccount(row)) !== null;

  /** What the checkout page is told about surcharging. Non-null only when a surcharge can apply. */
  async function publicSurcharge(row: Owned): Promise<PublicCheckout["surcharge"]> {
    const account = await surchargingAccount(row);
    return account ? { displayPercent: account.displayPercent } : null;
  }

  return {
    "/api/health": { GET: () => Response.json({ ok: true }) },

    // Whether each mode has its keys, never the secret ones themselves, and the server's address on the network.
    "/api/account": {
      GET: visitor((req: Request, workspace, server) => {
        // With a test account to lend, a hosted server gives a first-time visitor a workspace at once, so they
        // land in the builder. Without one, or when it is full, they are shown the keys screen instead.
        if (hosted && !workspace && sharedKeys("test") && startLimit.allow(clientAddress(req, server) ?? "unknown")) {
          const started = startWorkspace();
          if (started) return Response.json(account(started.id), { headers: { "Set-Cookie": started.cookie } });
        }
        return Response.json(account(workspace));
      }),
      // Hosted only: forgets this browser's workspace, its keys and its checkouts.
      DELETE: merchant((_req: Request, workspace) => {
        if (!hosted) return Response.json({ error: "Only a hosted workspace can be removed" }, { status: 400 });
        workspaces.remove(workspace);
        return Response.json(account(null), { headers: { "Set-Cookie": workspaceCookie("", 0) } });
      }),
    },

    // Saves or removes one mode's keys. On a hosted server, a browser's first save is what makes its workspace.
    "/api/account/keys/:mode": {
      PUT: visitor(async (req: Req, known, server) => {
        const mode = req.params.mode;
        if (mode !== "test" && mode !== "live") return notFound();
        if (!keyLimit.allow(clientAddress(req, server) ?? "unknown")) return Response.json({ error: TOO_MANY }, { status: 429 });
        const body = await readJson(req);
        if (!body.ok) return Response.json({ error: "Invalid JSON" }, { status: 400 });
        const parsed = keysSchema.safeParse(body.value);
        if (!parsed.success)
          return Response.json({ errors: parsed.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })) }, { status: 422 });
        const saved = known ? workspaces.keysFor(known, mode) : null;
        const next: Keys = {
          securityKey: parsed.data.securityKey || saved?.securityKey || "",
          tokenizationKey: parsed.data.tokenizationKey || saved?.tokenizationKey || "",
          // Only the live account surcharges, so a v4 key is kept for that one alone.
          v4Key: mode === "live" ? parsed.data.v4Key ?? saved?.v4Key ?? "" : "",
        };
        const errors: { field: string; message: string }[] = [];
        if (!next.securityKey) errors.push({ field: "securityKey", message: "Enter the security key" });
        if (!next.tokenizationKey) errors.push({ field: "tokenizationKey", message: "Enter the tokenization key" });
        if (errors.length) return Response.json({ errors }, { status: 422 });
        // A security key that is new here is checked with the gateway, by a query that reads and charges nothing.
        if (next.securityKey !== saved?.securityKey) {
          try {
            if (!(await gateway.checkKey(next.securityKey)))
              return Response.json({ errors: [{ field: "securityKey", message: "The gateway does not recognize this key. Check that you copied the whole security key." }] }, { status: 422 });
          } catch (e) {
            if (!(e instanceof GatewayUnreachable)) throw e;
            return Response.json({ error: "The gateway could not be reached to check this key. Try again in a moment." }, { status: 502 });
          }
        }
        const headers = new Headers();
        let workspace = known;
        if (!workspace) {
          const started = startWorkspace();
          if (!started) return Response.json({ error: "This server has no room for another workspace right now." }, { status: 503 });
          workspace = started.id;
          headers.set("Set-Cookie", started.cookie);
        }
        workspaces.setKeys(workspace, mode, next);
        return Response.json(account(workspace), { headers });
      }),
      DELETE: merchant((req: Req, workspace) => {
        const mode = req.params.mode;
        if (mode !== "test" && mode !== "live") return notFound();
        workspaces.setKeys(workspace, mode, null);
        return Response.json(account(workspace));
      }),
    },

    // For the builder: whether this mode's account can surcharge, and the most it adds. `available` is false
    // when the mode has no keys or the gateway could not be asked.
    "/api/account/surcharge": {
      GET: merchant(async (req: Request, workspace) => {
        const modes = new URL(req.url).searchParams.getAll("mode");
        const mode = modes[0];
        if (modes.length !== 1 || (mode !== "test" && mode !== "live"))
          return Response.json({ error: "mode must be test or live" }, { status: 400 });
        const account = await accountSurcharge(workspace, mode);
        return Response.json({
          available: account !== null,
          enabled: account?.enabled ?? false,
          displayPercent: account?.enabled ? account.displayPercent : null,
        });
      }),
    },

    // For the builder: the account's Product Manager, to pick line items from. `available` is false when the
    // mode has no keys or the gateway could not be asked.
    "/api/products": {
      GET: merchant(async (req: Request, workspace) => {
        const modes = new URL(req.url).searchParams.getAll("mode");
        const mode = modes[0];
        if (modes.length !== 1 || (mode !== "test" && mode !== "live"))
          return Response.json({ error: "mode must be test or live" }, { status: 400 });
        const products = await productsOf(workspace, mode);
        return Response.json({ available: products !== null, products: products ?? [] });
      }),
    },

    "/api/templates": { GET: merchant(() => Response.json({ templates })) },

    "/api/checkouts": {
      GET: merchant((req: Request, workspace) => Response.json({
        checkouts: db.listCheckouts(workspace).map((c) => ({
          ...view(req, c.id, c.config), createdAt: c.createdAt, updatedAt: c.updatedAt,
        })),
      })),
      POST: merchant(async (req: Request, workspace) => {
        const body = await readJson(req);
        if (!body.ok) return Response.json({ error: "Invalid JSON" }, { status: 400 });
        const whole = await completed(body.value, workspace);
        if (!whole.ok) return whole.response;
        const parsed = parseConfig(whole.value);
        if (!parsed.ok) return Response.json({ errors: parsed.errors }, { status: 422 });
        const refused = portalRefusal(parsed.config, workspace);
        if (refused) return refused;
        if (hosted && db.countCheckouts(workspace) >= HOSTED_CHECKOUT_LIMIT)
          return Response.json({ error: `A workspace holds at most ${HOSTED_CHECKOUT_LIMIT} checkouts. Delete one to make another.` }, { status: 409 });
        const id = newId("co");
        db.insertCheckout(id, parsed.config, workspace);
        return Response.json(view(req, id, parsed.config), { status: 201 });
      }),
    },

    // The full configuration, vault ID included: for the builder. The checkout page reads /public below.
    "/api/checkouts/:id": {
      GET: merchant((req: Req, workspace) => {
        const row = owned(workspace, req.params.id!);
        return row ? Response.json(view(req, row.id, row.config)) : notFound();
      }),
      PATCH: merchant(async (req: Req, workspace) => {
        const row = owned(workspace, req.params.id!);
        if (!row) return notFound();
        const body = await readJson(req);
        if (!body.ok) return Response.json({ error: "Invalid JSON" }, { status: 400 });
        const whole = await completed(deepMerge(row.config, body.value), workspace);
        if (!whole.ok) return whole.response;
        const parsed = parseConfig(whole.value);
        if (!parsed.ok) return Response.json({ errors: parsed.errors }, { status: 422 });
        const refused = portalRefusal(parsed.config, workspace);
        // A portal that was fine when it was chosen and has since been deleted, or moved to the other mode, is
        // dropped. Refusing would block every later save of a checkout for something its merchant did not touch.
        if (refused && parsed.config.manage.portalId === row.config.manage.portalId) parsed.config.manage.portalId = null;
        else if (refused) return refused;
        db.updateCheckout(row.id, parsed.config);
        return Response.json(view(req, row.id, parsed.config));
      }),
      DELETE: merchant((req: Req, workspace) =>
        owned(workspace, req.params.id!) && db.deleteCheckout(req.params.id!) ? new Response(null, { status: 204 }) : notFound()),
    },

    "/api/portals": {
      GET: merchant((_req: Request, workspace) => Response.json({
        portals: db.listPortals(workspace).map((p) => ({ ...portalView(p.id, p.config), createdAt: p.createdAt, updatedAt: p.updatedAt })),
      })),
      POST: merchant(async (req: Request, workspace) => {
        const body = await readJson(req);
        if (!body.ok) return Response.json({ error: "Invalid JSON" }, { status: 400 });
        const parsed = parsePortal(body.value);
        if (!parsed.ok) return Response.json({ errors: parsed.errors }, { status: 422 });
        if (hosted && db.listPortals(workspace).length >= HOSTED_CHECKOUT_LIMIT)
          return Response.json({ error: `A workspace holds at most ${HOSTED_CHECKOUT_LIMIT} portals. Delete one to make another.` }, { status: 409 });
        const id = newId("po");
        db.insertPortal(id, parsed.config, workspace);
        return Response.json(portalView(id, parsed.config), { status: 201 });
      }),
    },

    "/api/portals/:id": {
      GET: merchant((req: Req, workspace) => {
        const row = ownedPortal(workspace, req.params.id!);
        return row ? Response.json(portalView(row.id, row.config)) : notFound();
      }),
      PATCH: merchant(async (req: Req, workspace) => {
        const row = ownedPortal(workspace, req.params.id!);
        if (!row) return notFound();
        const body = await readJson(req);
        if (!body.ok) return Response.json({ error: "Invalid JSON" }, { status: 400 });
        const parsed = parsePortal(deepMerge(row.config, body.value));
        if (!parsed.ok) return Response.json({ errors: parsed.errors }, { status: 422 });
        db.updatePortal(row.id, parsed.config);
        return Response.json(portalView(row.id, parsed.config));
      }),
      DELETE: merchant((req: Req, workspace) =>
        ownedPortal(workspace, req.params.id!) && db.deletePortal(req.params.id!) ? new Response(null, { status: 204 }) : notFound()),
    },

    // A subscriber's private link. The answer to POST is the only time the link is shown: only its hash is kept.
    "/api/portals/:id/links": {
      GET: merchant((req: Req, workspace) => {
        const row = ownedPortal(workspace, req.params.id!);
        if (!row) return notFound();
        return Response.json({
          links: db.listLinks(row.id).map((l) => ({
            id: l.id, subscriptionId: l.subscriptionId, createdAt: l.createdAt, expiresAt: l.expiresAt, revokedAt: l.revokedAt, ended: l.ended !== null,
          })),
        });
      }),
      POST: merchant(async (req: Req, workspace) => {
        const row = ownedPortal(workspace, req.params.id!);
        if (!row) return notFound();
        const body = await readJson(req);
        if (!body.ok) return Response.json({ error: "Invalid JSON" }, { status: 400 });
        const parsed = linkSchema.safeParse(body.value);
        if (!parsed.success)
          return Response.json({ errors: parsed.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })) }, { status: 422 });
        const keys = keysOf(workspace, row.config.mode);
        if (!keys) return Response.json({ error: KEYS_REQUIRED }, { status: 401 });
        if (!linkLimit.allow(workspace)) return Response.json({ error: TOO_MANY }, { status: 429 });
        const theirs = !onLentAccount(workspace, row.config.mode) || db.startedSubscription(workspace, parsed.data.subscriptionId);
        try {
          // A link to a subscription the account does not have would open a page that says it has ended. One
          // that is not this workspace's to manage is answered the same way.
          if (!theirs || !(await gateway.getSubscription(keys.securityKey, parsed.data.subscriptionId)))
            return Response.json({ errors: [{ field: "subscriptionId", message: "The gateway has no subscription with this ID in this account." }] }, { status: 422 });
        } catch (e) {
          if (!(e instanceof GatewayUnreachable)) throw e;
          return Response.json({ error: "The gateway could not be reached to check this subscription. Try again in a moment." }, { status: 502 });
        }
        const made = links.create(row.id, parsed.data.subscriptionId, { expiresIn: parsed.data.expiresIn });
        return Response.json({ id: made.id, url: `${origin(req)}/m/${made.token}`, expiresAt: made.expiresAt }, { status: 201 });
      }),
    },

    "/api/portals/:id/links/:linkId": {
      DELETE: merchant((req: Req, workspace) => {
        const row = ownedPortal(workspace, req.params.id!);
        const link = row ? db.getLink(req.params.linkId!) : null;
        if (!link || link.portalId !== row!.id) return notFound();
        return db.revokeLink(link.id, new Date(now()).toISOString()) ? new Response(null, { status: 204 }) : notFound();
      }),
    },

    // For the builder's pickers. `available` is false when the mode has no keys or the gateway could not be asked.
    "/api/plans": {
      GET: merchant(async (req: Request, workspace) => {
        const mode = modeOf(req);
        if (!mode) return Response.json({ error: "mode must be test or live" }, { status: 400 });
        const keys = keysOf(workspace, mode);
        try {
          return Response.json(keys ? { available: true, plans: await gateway.listPlans(keys.securityKey) } : { available: false, plans: [] });
        } catch (e) {
          if (!(e instanceof GatewayUnreachable)) throw e;
          return Response.json({ available: false, plans: [] });
        }
      }),
    },
    "/api/subscriptions": {
      GET: merchant(async (req: Request, workspace) => {
        const mode = modeOf(req);
        if (!mode) return Response.json({ error: "mode must be test or live" }, { status: 400 });
        // On a lent account there is nothing to pick from: see onLentAccount.
        if (onLentAccount(workspace, mode)) return Response.json({ available: false, shared: true, subscriptions: [] });
        const keys = keysOf(workspace, mode);
        try {
          return Response.json(keys ? { available: true, subscriptions: await gateway.listSubscriptions(keys.securityKey) } : { available: false, subscriptions: [] });
        } catch (e) {
          if (!(e instanceof GatewayUnreachable)) throw e;
          return Response.json({ available: false, subscriptions: [] });
        }
      }),
    },

    // ---- Customer routes: open to any caller that has the checkout's link. ----

    "/api/checkouts/:id/public": {
      GET: async (req: Req) => {
        const row = db.getCheckout(req.params.id!);
        if (!row) return notFound();
        const keys = keysOf(row.workspaceId, row.config.mode);
        const [savedCard, surcharge, config] = await Promise.all([
          savedCardForPage(row), publicSurcharge(row), current(row.config, row.workspaceId, PRODUCTS_LIMIT_MS),
        ]);
        return Response.json(toPublicCheckout(row.id, config, keys?.tokenizationKey ?? null, savedCard, surcharge));
      },
    },

    // For the builder (a merchant route): the card a returning customer would be offered, asked afresh each time.
    // Only what the checkout page itself shows.
    "/api/checkouts/:id/saved-card": {
      GET: merchant(async (req: Req, workspace) => {
        const row = owned(workspace, req.params.id!);
        if (!row) return notFound();
        let savedCard: SavedCard | null = null;
        try {
          savedCard = await savedCardFor(row);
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
        const row = db.getCheckout(req.params.id!);
        if (row && !within(limits.pay, req, server))
          return Response.json({ status: "error", code: "rate_limited", message: TOO_MANY } satisfies PayResponse, { status: 429 });
        const body = await readJson(req);
        if (!body.ok) return Response.json({ error: "Invalid JSON" }, { status: 400 });
        // On a hosted server the address is already the caller's own, as the proxy gave it.
        const ip = customerIp(clientAddress(req, server), hosted ? null : req.headers.get("x-forwarded-for"));
        // The checkout is charged with its own workspace's keys. With no such checkout, handlePay answers before it asks for any.
        const workspaceId = row?.workspaceId ?? LOCAL_WORKSPACE;
        const r = await handlePay(
          { ...deps, keysFor: (mode) => keysOf(workspaceId, mode) }, req.params.id!, body.value, ip,
          (config) => surchargeApplies({ config, workspaceId }), new Date(now()),
          (config) => current(config, workspaceId),
          // A portal deleted or moved to the other mode since the checkout was saved leaves the payment as it
          // is, without a link: the link would open the subscription with the wrong account's keys.
          (portalId, subscriptionId, paymentId, mode) => {
            const portal = db.getPortal(portalId);
            if (portal?.workspaceId === workspaceId && portal.config.mode === mode) links.create(portalId, subscriptionId, { paymentId });
          },
        );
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
        const config = await current(row.config, row.workspaceId);
        // The amount is checked first, so a bad one is refused the same way whether or not surcharging applies.
        let base: number;
        try {
          base = computeTotals(config.charge, parsed.data.customAmount).total;
        } catch (e) {
          if (!(e instanceof AmountError)) throw e;
          return Response.json({ errors: [{ field: "customAmount", message: e.message }] }, { status: 422 });
        }
        const keys = keysOf(row.workspaceId, config.mode);
        if (!keys || !(await surchargeApplies(row))) return Response.json(NO_QUOTE);

        // A typed card is quoted on the BIN the page sends. The saved card is quoted on the vault's, whatever was sent.
        let bin: string | null = parsed.data.card === "new" ? parsed.data.bin ?? null : null;
        if (parsed.data.card === "saved") {
          try {
            bin = (await vaultCardFor(row, true))?.bin ?? null;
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
        // The link made for this subscriber when the payment started their subscription, if the checkout has a portal.
        const manageToken = p.subscriptionId ? links.tokenFor(p.id) : null;
        const receipt: Receipt = {
          paymentId: p.id, checkoutId: p.checkoutId, mode: snapshot.mode, amount: p.amount,
          cardBrand: p.cardBrand, cardLast4: p.cardLast4, transactionId: p.transactionId, paidAt: p.createdAt,
          poNumber: snapshot.poNumber ?? null, orderId: snapshot.orderId ?? null,
          headline: snapshot.headline, thankYou: snapshot.thankYou, branding: snapshot.branding,
          lines: totals.lines, subtotal: totals.subtotal, tax: totals.tax, shipping: totals.shipping,
          surcharge: snapshot.surcharge, surchargePercent: snapshot.surchargePercent,
          subscription: snapshot.interval
            ? { interval: snapshot.interval, nextBillingDate: p.nextBillingDate, setupFailed: Boolean(p.subscriptionError) }
            : null,
          manageUrl: manageToken ? `/m/${manageToken}` : null,
        };
        return Response.json(receipt);
      },
    },

    // ---- Subscriber routes: open to whoever holds a subscription's private link. ----
    "/api/manage/:token": { GET: subscriber((token) => manage.get(token), false) },
    "/api/manage/:token/plan": { POST: subscriber((token, body) => manage.switchPlan(token, body)) },
    "/api/manage/:token/card": { POST: subscriber((token, body) => manage.changeCard(token, body)) },
    "/api/manage/:token/cancel": { POST: subscriber((token) => manage.cancel(token), false) },
  };
}
