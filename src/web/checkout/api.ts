import type { PublicCheckout, Receipt } from "../../shared/public";
import { UNKNOWN_MESSAGE } from "./payOutcome";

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
