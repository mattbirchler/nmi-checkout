import type { CheckoutConfig, FieldError } from "../../shared/config";
import type { SavedCard } from "../../shared/public";
import type { SurchargeAccount } from "./surchargeToggle";
import { BUILDER_LOCAL_ONLY } from "../../shared/access";

export type CheckoutView = { id: string; url: string; config: CheckoutConfig };
export type CheckoutSummary = CheckoutView & { createdAt: string; updatedAt: string };
/** `lanOrigin` is where a phone on the same network finds the server, or null when there is no such address. */
export type Account = { modes: { test: boolean; live: boolean }; lanOrigin?: string | null };
export type MerchantTemplate = { key: string; label: string; description: string; config: CheckoutConfig };
/** The API's answer to a request, whatever it was: the status and the body as sent. */
export type ApiResponse = { status: number; statusText: string; body: unknown };
export type PatchResult = { ok: true; config: CheckoutConfig } | { ok: false; errors: FieldError[] };

const path = (id: string) => `/api/checkouts/${encodeURIComponent(id)}`;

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

async function isLocalOnly(res: Response): Promise<boolean> {
  if (res.status !== 403) return false;
  try { return (await res.clone().json())?.error === BUILDER_LOCAL_ONLY; } catch { return false; }
}

/** A response the caller has no branch for. A failed request rejects the same way, so callers catch once. */
async function expectOk(res: Response): Promise<Response> {
  if (await isLocalOnly(res)) throw new BuilderLocalOnly();
  if (!res.ok) throw new HttpError(res.status);
  return res;
}

/** HTTP/2 sends no reason phrase, so the ones this API uses are written out. */
const STATUS_TEXT: Record<number, string> = { 201: "Created", 400: "Bad Request", 422: "Unprocessable Entity" };

export const merchantApi = {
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

  /** Whether the account behind a mode can surcharge, and the most it adds. */
  async getSurchargeAccount(mode: CheckoutConfig["mode"]): Promise<SurchargeAccount> {
    return (await expectOk(await fetch(`/api/account/surcharge?mode=${mode}`))).json();
  },

  async getTemplates(): Promise<MerchantTemplate[]> {
    const res = await expectOk(await fetch("/api/templates"));
    return (await res.json()).templates;
  },
};
