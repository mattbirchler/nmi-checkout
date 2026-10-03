import type { CheckoutConfig, FieldError } from "../../shared/config";

export type CheckoutView = { id: string; url: string; config: CheckoutConfig };
export type CheckoutSummary = CheckoutView & { createdAt: string; updatedAt: string };
export type Account = { modes: { test: boolean; live: boolean } };
export type MerchantTemplate = { key: string; label: string; description: string; config: CheckoutConfig };
export type PatchResult = { ok: true; config: CheckoutConfig } | { ok: false; errors: FieldError[] };

const path = (id: string) => `/api/checkouts/${encodeURIComponent(id)}`;

const json = (method: string, body: unknown): RequestInit => ({
  method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});

/** A response the caller has no branch for. A failed request rejects the same way, so callers catch once. */
async function expectOk(res: Response): Promise<Response> {
  if (!res.ok) throw new Error(`Request failed with status ${res.status}`);
  return res;
}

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
    const res = await fetch(path(id), json("PATCH", config));
    if (res.status === 422) return { ok: false, errors: (await res.json()).errors };
    return { ok: true, config: (await (await expectOk(res)).json()).config };
  },

  async deleteCheckout(id: string): Promise<void> {
    const res = await fetch(path(id), { method: "DELETE" });
    // Already gone is what the caller wanted.
    if (res.status !== 404) await expectOk(res);
  },

  async getAccount(): Promise<Account> {
    return (await expectOk(await fetch("/api/account"))).json();
  },

  async getTemplates(): Promise<MerchantTemplate[]> {
    const res = await expectOk(await fetch("/api/templates"));
    return (await res.json()).templates;
  },
};
