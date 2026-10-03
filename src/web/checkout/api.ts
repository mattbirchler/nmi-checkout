import type { PublicCheckout, PayResponse, Receipt } from "../../shared/public";

export async function fetchPublicCheckout(id: string): Promise<PublicCheckout | null> {
  const res = await fetch(`/api/checkouts/${encodeURIComponent(id)}/public`);
  return res.ok ? res.json() : null;
}

export async function fetchReceipt(paymentId: string): Promise<Receipt | null> {
  const res = await fetch(`/api/payments/${encodeURIComponent(paymentId)}/receipt`);
  return res.ok ? res.json() : null;
}

export async function submitPayment(id: string, body: unknown): Promise<PayResponse> {
  try {
    const res = await fetch(`/api/checkouts/${encodeURIComponent(id)}/pay`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    return await res.json();
  } catch {
    return { status: "unknown", message: "We couldn't confirm whether your payment went through. Please contact the merchant before trying again." };
  }
}
