import { offeredWallets, type CheckoutConfig, type FieldError, type Wallet } from "./config";
import type { Totals } from "./amount";

export type SavedCard = { brand: string | null; last4: string; exp: string | null };

export type PublicCheckout = {
  id: string;
  mode: CheckoutConfig["mode"];
  tokenizationKey: string | null;
  savedCard: SavedCard | null;
  charge: CheckoutConfig["charge"];
  fields: CheckoutConfig["fields"];
  content: CheckoutConfig["content"];
  branding: CheckoutConfig["branding"];
  offerSave: boolean;
  /** Set only when a surcharge can apply. `displayPercent` is the most a credit card could be surcharged, as "3.00". */
  surcharge: { displayPercent: string } | null;
  /** The wallet buttons the page may draw. Empty when the checkout offers none. */
  wallets: Wallet[];
  /** What the merchant already knows about the customer, for the fields this checkout shows. The form starts with it. */
  prefill: Prefill;
  /** Where "Cancel" on the page leads, or null when the merchant gave no such link. */
  cancelUrl: string | null;
};

type PrefillAddress = { address1?: string; address2?: string; city?: string; state?: string; zip?: string };
export type Prefill = { name?: string; email?: string; phone?: string; company?: string; billing?: PrefillAddress; shipping?: PrefillAddress };

/** The customer's details the page may start with: only those with a value, and only for fields the checkout shows. */
function prefillOf(config: CheckoutConfig): Prefill {
  const { details } = config.customer, { fields } = config;
  const filled = <T extends object>(o: T | undefined): T | undefined => {
    const kept = Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v));
    return Object.keys(kept).length ? kept as T : undefined;
  };
  return filled({
    name: details.name,
    email: fields.email !== "off" ? details.email : undefined,
    phone: fields.phone !== "off" ? details.phone : undefined,
    company: fields.company !== "off" ? details.company : undefined,
    billing: fields.billingAddress !== "off" ? filled(details.billing) : undefined,
    shipping: fields.shippingAddress !== "off" ? filled(details.shipping) : undefined,
  }) ?? {};
}

export function toPublicCheckout(
  id: string, config: CheckoutConfig, tokenizationKey: string | null, savedCard: SavedCard | null,
  surcharge: PublicCheckout["surcharge"] = null,
): PublicCheckout {
  return {
    id, mode: config.mode, tokenizationKey, savedCard,
    charge: config.charge, fields: config.fields, content: config.content, branding: config.branding,
    offerSave: config.customer.offerSave, surcharge, wallets: offeredWallets(config), cancelUrl: config.redirects.cancelUrl,
    prefill: prefillOf(config),
  };
}

export type PayResponse =
  /** `redirectUrl` is the merchant's success link, when there is one: the page goes there in place of the receipt. */
  | { status: "paid"; paymentId: string; receiptUrl: string; redirectUrl?: string }
  /**
    `code` is set on an error the page handles in its own way. "rate_limited": too many attempts in a minute,
    nothing was read or stored, and the same attempt may be sent again later.
  */
  | { status: "declined" | "error" | "unknown" | "in_progress"; message: string; code?: "rate_limited" }
  /** Nothing was charged: the surcharge differs from the one the page showed. `total` includes `surcharge`, both in cents. */
  | { status: "surcharge_changed"; surcharge: number; percent: number | null; total: number; message: string }
  /** Nothing was charged: the checkout's total is not the one the page showed, because it was edited after the page loaded. */
  | { status: "checkout_changed"; message: string }
  | { status: "invalid"; errors: FieldError[] };

/** Built from what was stored when the payment was made, so editing the checkout later does not change it. */
export type Receipt = {
  paymentId: string;
  /** The checkout the payment was made on. */
  checkoutId: string;
  mode: CheckoutConfig["mode"];
  /** What was charged, in cents: subtotal, tax, shipping and surcharge together. */
  amount: number;
  cardBrand: string | null;
  cardLast4: string | null;
  transactionId: string | null;
  /** The customer's own references, when the checkout asked for them and they gave one. */
  poNumber: string | null;
  orderId: string | null;
  paidAt: string;
  headline: string;
  thankYou: string;
  branding: CheckoutConfig["branding"];
  lines: Totals["lines"];
  subtotal: number;
  tax: number;
  shipping: number;
  /** In cents. Zero when the payment carried no surcharge. */
  surcharge: number;
  /** The rate the surcharge was quoted at, as 2.49 for 2.49%. Null when there was none. */
  surchargePercent: number | null;
  subscription: { interval: "week" | "month" | "year"; nextBillingDate: string | null; setupFailed: boolean } | null;
  /** Where this subscriber manages their subscription, when the checkout gave them a portal. A path on this site. */
  manageUrl: string | null;
};