import type { FieldError } from "../../shared/config";
import type { PublicPortal } from "../../shared/portal";

const path = (token: string) => `/api/manage/${encodeURIComponent(token)}`;

/** The portal for this link. Null when the link no longer works. Throws when it could not be asked. */
export async function fetchPortal(token: string): Promise<PublicPortal | null> {
  const res = await fetch(path(token));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`status ${res.status}`);
  return await res.json() as PublicPortal;
}

export type ActionResult = { ok: true; portal: PublicPortal } | { ok: false; errors?: FieldError[]; error: string };

/** Sends one change. A failure always carries a sentence that can be shown as it is. */
export async function sendAction(token: string, action: "plan" | "card" | "cancel", body: unknown = {}): Promise<ActionResult> {
  try {
    const res = await fetch(`${path(token)}/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({})) as { error?: string; errors?: FieldError[] };
    if (res.ok) return { ok: true, portal: data as unknown as PublicPortal };
    return { ok: false, errors: data.errors, error: data.error ?? data.errors?.[0]?.message ?? "Something went wrong. Try again in a moment." };
  } catch {
    return { ok: false, error: "We couldn't reach the server. Check your connection and try again." };
  }
}
