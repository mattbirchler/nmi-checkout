import type { PublicCheckout, Receipt } from "../../shared/public";
import { UNKNOWN_MESSAGE } from "./payOutcome";
import { noteForReason, quoteFromServer, type Quote } from "./surchargeState";

/**
 * The checkout as the page shows it, or null when the server has no such checkout (the link is wrong, or it was
 * removed). Anything else that goes wrong rejects: the request failed, or the server answered with an error. That
 * is a failure to load, which another try may fix, and not a missing checkout.
 */
export async function fetchPublicCheckout(id: string): Promise<PublicCheckout | null> {
  const res = await fetch(`/api/checkouts/${encodeURIComponent(id)}/public`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`The checkout could not be loaded (status ${res.status})`);
  return res.json();
}

export async function fetchReceipt(paymentId: string): Promise<Receipt | null> {
  const res = await fetch(`/api/payments/${encodeURIComponent(paymentId)}/receipt`);
  return res.ok ? res.json() : null;
}

/**
 * The parsed response body, whatever it is. Nothing here is trusted to be a PayResponse: payOutcome() decides
 * what the page does with it. A request or a body that fails is an unknown outcome.
 */
export async function submitPayment(id: string, body: unknown): Promise<unknown> {
  try {
    const res = await fetch(`/api/checkouts/${encodeURIComponent(id)}/pay`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    return await res.json();
  } catch {
    return { status: "unknown", message: UNKNOWN_MESSAGE };
  }
}

/** How long the page waits for a quote. Shorter than the server's own limit, so the page gives up first. */
export const QUOTE_LIMIT_MS = 4_000;

/**
 * The surcharge a card would carry, by the same check the pay route runs. Null when it could not be had: the
 * request failed, the answer was not a quote, or it did not come within `limitMs` (the request is then aborted).
 * The server checks again at payment, so a quote that is not had never holds up a sale.
 */
export async function requestSurchargeQuote(
  id: string,
  body: {
    /** The saved card is quoted on the card on file. A typed card is quoted on its BIN, as the payment component reports it. */
    card: "saved" | "new"; bin?: string;
    billing: { address1: string; city: string; state: string; zip: string }; customAmount?: number;
  },
  signal?: AbortSignal,
  limitMs: number = QUOTE_LIMIT_MS,
): Promise<Quote | null> {
  const abort = new AbortController();
  const stop = () => abort.abort();
  const timer = setTimeout(stop, limitMs);
  if (signal?.aborted) stop();
  signal?.addEventListener("abort", stop);
  try {
    const res = await fetch(`/api/checkouts/${encodeURIComponent(id)}/surcharge-quote`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: abort.signal,
    });
    if (!res.ok) return null;
    const { surcharge, percent, reason } = await res.json();
    if (typeof surcharge !== "number" || !Number.isSafeInteger(surcharge) || surcharge < 0) return null;
    return quoteFromServer(surcharge, typeof percent === "number" && Number.isFinite(percent) ? percent : null, noteForReason(reason));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}
