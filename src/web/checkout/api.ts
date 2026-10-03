import type { PublicCheckout, Receipt } from "../../shared/public";
import { UNKNOWN_MESSAGE } from "./payOutcome";
import { NO_SURCHARGE, quoteFromServer, type Quote } from "./surchargeState";

export async function fetchPublicCheckout(id: string): Promise<PublicCheckout | null> {
  const res = await fetch(`/api/checkouts/${encodeURIComponent(id)}/public`);
  return res.ok ? res.json() : null;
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

/**
 * The surcharge a card would carry, by the same check the pay route runs. Any failure is no surcharge:
 * the server checks again at payment, and a surcharge check never holds up a sale.
 */
export async function fetchSurchargeQuote(
  id: string,
  body: {
    /** The saved card is quoted on the card on file. A typed card is quoted on its BIN, as Collect.js reports it. */
    card: "saved" | "new"; bin?: string;
    billing: { address1: string; city: string; state: string; zip: string }; customAmount?: number;
  },
  signal?: AbortSignal,
): Promise<Quote> {
  try {
    const res = await fetch(`/api/checkouts/${encodeURIComponent(id)}/surcharge-quote`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal,
    });
    if (!res.ok) return NO_SURCHARGE;
    const { surcharge, percent, reason } = await res.json();
    if (typeof surcharge !== "number" || !Number.isSafeInteger(surcharge) || surcharge < 0) return NO_SURCHARGE;
    return quoteFromServer(surcharge, typeof percent === "number" && Number.isFinite(percent) ? percent : null,
      reason === "non_credit_card" ? "not_credit" : "none");
  } catch {
    return NO_SURCHARGE;
  }
}
