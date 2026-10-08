import type { CheckoutConfig, FieldError } from "../../shared/config";
import type { SavedCard } from "../../shared/public";
import type { Product } from "../../shared/products";
import type { Plan, PortalConfig, Subscription } from "../../shared/portal";
import type { SurchargeAccount } from "./surchargeToggle";
import { BUILDER_LOCAL_ONLY, KEYS_REQUIRED } from "../../shared/access";

export type CheckoutView = { id: string; url: string; config: CheckoutConfig };
export type CheckoutSummary = CheckoutView & { createdAt: string; updatedAt: string };
export type Mode = CheckoutConfig["mode"];
/** A mode's saved keys, as far as the page is ever told: the end of the security key, and the tokenization key (which is public). */
export type KeySummary = { securityKeyEnding: string; tokenizationKey: string; hasV4Key: boolean };
/**
  `modes` says which can take payments. `keys` is what was saved in the builder, and `env` marks a mode running
  on the server's own account instead (a local server's .env, or a hosted server's shared test account). `hosted` is a server on the internet, where each browser
  has its own workspace. `lanOrigin` is where a phone on the same network finds a local server, or null.
*/
export type Account = {
  modes: Record<Mode, boolean>; lanOrigin?: string | null;
  hosted?: boolean; keys?: Record<Mode, KeySummary | null>; env?: Record<Mode, boolean>;
  /** Whether a mode has the server's own account behind it: what it runs on with no keys saved, or once they are removed. */
  shared?: Record<Mode, boolean>;
};
export type KeyFields = { securityKey?: string; tokenizationKey?: string; v4Key?: string };
/** Saving keys: the account as it now is, the fields that were refused, or a sentence about why nothing was saved. */
export type SaveKeysResult =
  | { ok: true; account: Account }
  | { ok: false; errors: FieldError[]; message?: undefined }
  | { ok: false; errors?: undefined; message: string };
export type MerchantTemplate = { key: string; label: string; description: string; config: CheckoutConfig };
/** The API's answer to a request, whatever it was: the status and the body as sent. */
export type ApiResponse = { status: number; statusText: string; body: unknown };
export type PatchResult = { ok: true; config: CheckoutConfig } | { ok: false; errors: FieldError[] };

const path = (id: string) => `/api/checkouts/${encodeURIComponent(id)}`;
export type PortalView = { id: string; config: PortalConfig };
export type PortalSummary = PortalView & { createdAt: string; updatedAt: string };
const portalPath = (id: string) => `/api/portals/${encodeURIComponent(id)}`;

const json = (method: string, body: unknown): RequestInit => ({
  method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});

/** The server answered, but not with success. A request that got no answer rejects with something else. */
export class HttpError extends Error {
  constructor(readonly status: number) {
    super(`Request failed with status ${status}`);
  }
}

/**
  The server serves the builder only to the machine it runs on, and this page was opened from another one (a
  phone that scanned a checkout's QR code, say). Not a fault to retry: the page says so in place of the builder.
*/
export class BuilderLocalOnly extends HttpError {
  constructor() {
    super(403);
    this.message = BUILDER_LOCAL_ONLY;
  }
}

/** A hosted server has no workspace for this browser: its keys were never added here, or its workspace was removed. */
export class KeysRequired extends HttpError {
  constructor() {
    super(401);
    this.message = KEYS_REQUIRED;
  }
}

async function errorIs(res: Response, status: number, error: string): Promise<boolean> {
  if (res.status !== status) return false;
  try { return (await res.clone().json())?.error === error; } catch { return false; }
}
const isLocalOnly = (res: Response) => errorIs(res, 403, BUILDER_LOCAL_ONLY);

/** A response the caller has no branch for. A failed request rejects the same way, so callers catch once. */
async function expectOk(res: Response): Promise<Response> {
  if (await isLocalOnly(res)) throw new BuilderLocalOnly();
  if (await errorIs(res, 401, KEYS_REQUIRED)) throw new KeysRequired();
  if (!res.ok) throw new HttpError(res.status);
  return res;
}

/** HTTP/2 sends no reason phrase, so the ones this API uses are written out. */
const STATUS_TEXT: Record<number, string> = { 201: "Created", 400: "Bad Request", 422: "Unprocessable Entity" };

export const merchantApi = {
  async listPortals(): Promise<PortalSummary[]> {
    return ((await (await expectOk(await fetch("/api/portals"))).json()) as { portals: PortalSummary[] }).portals;
  },
  async createPortal(body: unknown): Promise<PortalView> {
    return await (await expectOk(await fetch("/api/portals", json("POST", body)))).json() as PortalView;
  },
  async getPortal(id: string): Promise<PortalView | null> {
    const res = await fetch(portalPath(id));
    return res.status === 404 ? null : await (await expectOk(res)).json() as PortalView;
  },
  async patchPortal(id: string, patch: unknown): Promise<{ ok: true; config: PortalConfig } | { ok: false; errors: FieldError[] }> {
    const res = await fetch(portalPath(id), json("PATCH", patch));
    if (res.status === 422) return { ok: false, errors: ((await res.json()) as { errors: FieldError[] }).errors };
    return { ok: true, config: ((await (await expectOk(res)).json()) as PortalView).config };
  },
  async deletePortal(id: string): Promise<void> {
    await expectOk(await fetch(portalPath(id), { method: "DELETE" }));
  },
  async listPlans(mode: Mode): Promise<{ available: boolean; plans: Plan[] }> {
    return await (await expectOk(await fetch(`/api/plans?mode=${mode}`))).json() as { available: boolean; plans: Plan[] };
  },
  async listSubscriptions(mode: Mode): Promise<{ available: boolean; shared?: boolean; subscriptions: Subscription[] }> {
    return await (await expectOk(await fetch(`/api/subscriptions?mode=${mode}`))).json() as { available: boolean; shared?: boolean; subscriptions: Subscription[] };
  },
  async createLink(portalId: string, body: { subscriptionId: string; expiresIn?: number }):
    Promise<{ ok: true; link: { id: string; url: string; expiresAt: string | null } } | { ok: false; error: string }> {
    const res = await fetch(`${portalPath(portalId)}/links`, json("POST", body));
    const data = await res.json().catch(() => ({})) as any;
    return res.ok ? { ok: true, link: data } : { ok: false, error: data.errors?.[0]?.message ?? data.error ?? "The link could not be made. Try again." };
  },

  async listCheckouts(): Promise<CheckoutSummary[]> {
    const res = await expectOk(await fetch("/api/checkouts"));
    return (await res.json()).checkouts;
  },

  /** null when there is no such checkout. */
  async getCheckout(id: string): Promise<CheckoutView | null> {
    const res = await fetch(path(id));
    if (res.status === 404) return null;
    return (await expectOk(res)).json();
  },

  async createCheckout(config: CheckoutConfig): Promise<CheckoutView> {
    return (await expectOk(await fetch("/api/checkouts", json("POST", config)))).json();
  },

  /** A patch is merged into the saved configuration. Invalid input comes back as field errors, not a rejection. */
  async patchCheckout(id: string, config: unknown): Promise<PatchResult> {
    const init = json("PATCH", config);
    // The builder saves as the page is being left, and only a keepalive request outlives its page. The browser
    // caps those at 64KB, so a config carrying a large inline logo goes without.
    if ((init.body as string).length < 20_000) init.keepalive = true;
    const res = await fetch(path(id), init);
    if (res.status === 422) return { ok: false, errors: (await res.json()).errors };
    return { ok: true, config: (await (await expectOk(res)).json()).config };
  },

  async deleteCheckout(id: string): Promise<void> {
    const res = await fetch(path(id), { method: "DELETE" });
    // Already gone is what the caller wanted.
    if (res.status !== 404) await expectOk(res);
  },

  /**
   * Posts a request body to the create endpoint exactly as a developer's own code would, and hands back the
   * answer as it came: a 422 with its field errors is a result here, not a failure. Rejects only with no answer.
   */
  async runCreate(body: unknown): Promise<ApiResponse> {
    const res = await fetch("/api/checkouts", json("POST", body));
    const text = await res.text();
    let parsed: unknown = text;
    try { parsed = JSON.parse(text); } catch { /* Not JSON: shown as the text it is. */ }
    return { status: res.status, statusText: STATUS_TEXT[res.status] ?? res.statusText, body: parsed };
  },

  /** The card saved under the checkout's vault ID as it is stored now, or null. Never the vault ID itself. */
  async getSavedCard(id: string): Promise<SavedCard | null> {
    const res = await expectOk(await fetch(`${path(id)}/saved-card`));
    return (await res.json()).savedCard;
  },

  async getAccount(): Promise<Account> {
    return (await expectOk(await fetch("/api/account"))).json();
  },

  /** Saves one mode's keys. A field left out keeps what is saved. The first save on a hosted server makes this browser's workspace. */
  async saveKeys(mode: Mode, fields: KeyFields): Promise<SaveKeysResult> {
    const res = await fetch(`/api/account/keys/${mode}`, json("PUT", fields));
    if (res.ok) return { ok: true, account: await res.json() };
    if (await isLocalOnly(res)) throw new BuilderLocalOnly();
    let body: any = null;
    try { body = await res.json(); } catch { /* No sentence to show: the one below stands in. */ }
    if (res.status === 422 && Array.isArray(body?.errors)) return { ok: false, errors: body.errors };
    return { ok: false, message: typeof body?.error === "string" ? body.error : "The keys could not be saved. Try again." };
  },

  async removeKeys(mode: Mode): Promise<Account> {
    return (await expectOk(await fetch(`/api/account/keys/${mode}`, { method: "DELETE" }))).json();
  },

  /** Hosted only: forgets this browser's workspace, with its keys and checkouts. */
  async removeWorkspace(): Promise<Account> {
    return (await expectOk(await fetch("/api/account", { method: "DELETE" }))).json();
  },

  /** Whether the account behind a mode can surcharge, and the most it adds. */
  async getSurchargeAccount(mode: CheckoutConfig["mode"]): Promise<SurchargeAccount> {
    return (await expectOk(await fetch(`/api/account/surcharge?mode=${mode}`))).json();
  },

  /** The account's Product Manager for a mode. Null when the mode has no keys or the gateway could not be asked. */
  async getProducts(mode: Mode): Promise<Product[] | null> {
    const body = await (await expectOk(await fetch(`/api/products?mode=${mode}`))).json();
    return body.available ? body.products : null;
  },

  async getTemplates(): Promise<MerchantTemplate[]> {
    const res = await expectOk(await fetch("/api/templates"));
    return (await res.json()).templates;
  },
};
