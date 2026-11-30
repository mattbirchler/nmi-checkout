import type { PublicCheckout } from "../../shared/public";
import { AmountError, computeTotals, parseAmountInput } from "../../shared/amount";
import { payBodySchema, validateSubmission } from "../../shared/submission";

export type Address = { address1: string; address2: string; city: string; state: string; zip: string; country: string };
export type FormValues = {
  name: string; email: string; phone: string; company: string; poNumber: string; orderId: string;
  billing: Address; shipping: Address; shippingSameAsBilling: boolean;
  custom: Record<string, string | boolean>; consents: string[];
  amountText: string; saveCard: boolean; useSavedCard: boolean;
};

const ADDRESS_PARTS = ["address1", "address2", "city", "state", "zip"] as const;
const emptyAddress = (): Address => ({ address1: "", address2: "", city: "", state: "", zip: "", country: "US" });

export function initialValues(c: PublicCheckout): FormValues {
  const preset = c.charge.type === "custom" ? c.charge.presets[0] : undefined;
  // What the merchant already knew about the customer. The customer can change any of it.
  const known = c.prefill;
  const billing = { ...emptyAddress(), ...known.billing }, shipping = { ...emptyAddress(), ...known.shipping };
  // A shipping address the merchant gave that is not the billing one has to be on screen, so its fields start open.
  const shipsElsewhere = known.shipping !== undefined && ADDRESS_PARTS.some((part) => shipping[part] !== billing[part]);
  return {
    name: known.name ?? "", email: known.email ?? "", phone: known.phone ?? "", company: known.company ?? "", poNumber: "", orderId: "",
    billing, shipping,
    // Preselected only when billing is always filled in. With optional billing the shipping fields start open.
    shippingSameAsBilling: c.fields.billingAddress === "required" && !shipsElsewhere,
    custom: {}, consents: [],
    amountText: preset ? (preset / 100).toFixed(2) : "",
    saveCard: false, useSavedCard: c.savedCard !== null,
  };
}

/**
  The total on the page before any surcharge, in cents: the same sum the summary and the pay button are drawn
  from. Zero while a custom amount is missing or out of range, when no total is on screen.
*/
function shownTotal(c: PublicCheckout, customAmount: number | null): number {
  try {
    return computeTotals(c.charge, customAmount ?? undefined).total;
  } catch (e) {
    if (e instanceof AmountError) return 0;
    throw e;
  }
}

export function toPayBody(
  v: FormValues, c: PublicCheckout,
  extra: {
    attemptId: string; paymentToken?: string; card?: { brand: string; last4: string; bin?: string };
    /** The surcharge on screen when the customer paid, in cents. */
    surcharge?: number;
    /** The token came from Apple Pay or Google Pay. */
    wallet?: boolean;
  },
): object {
  const useSaved = v.useSavedCard && c.savedCard !== null;
  const amount = c.charge.type === "custom" ? parseAmountInput(v.amountText) : null;
  // The server quotes a typed card by its BIN. One it would refuse as malformed is left out, which means no surcharge.
  const bin = extra.card?.bin && /^\d{6,8}$/.test(extra.card.bin) ? extra.card.bin : undefined;
  const card = extra.card && { brand: extra.card.brand, last4: extra.card.last4 };
  return {
    attemptId: extra.attemptId,
    expectedTotal: shownTotal(c, amount),
    ...(useSaved ? { useSavedCard: true } : { paymentToken: extra.paymentToken, card, ...(bin ? { bin } : {}), ...(extra.wallet ? { wallet: true } : {}) }),
    surcharge: extra.surcharge ?? 0,
    saveCard: !useSaved && !extra.wallet && c.offerSave && v.saveCard,
    ...(amount !== null ? { customAmount: amount } : {}),
    name: v.name, email: v.email, phone: v.phone, company: v.company, poNumber: v.poNumber, orderId: v.orderId,
    billing: v.billing,
    shipping: shippingFollowsBilling(v, c) ? v.billing : v.shipping,
    custom: v.custom, consents: v.consents,
  };
}

/** `wallet`: the payment is one approved in Apple Pay or Google Pay, which has no name on a card to give. */
export function fieldErrors(v: FormValues, c: PublicCheckout, wallet = false): Record<string, string> {
  const body = payBodySchema.parse(toPayBody(v, c, { attemptId: "00000000-0000-4000-8000-000000000000", paymentToken: "x", wallet }));
  const config = { fields: c.fields, content: c.content };
  const out: Record<string, string> = {};
  for (const e of validateSubmission(config, body, c.savedCard !== null)) {
    if (e.field !== "payment") out[e.field] = e.message;
  }
  // Shipping copied from billing has no fields of its own, so its errors belong to the billing fields the customer can see.
  if (shippingFollowsBilling(v, c)) {
    for (const [field, message] of Object.entries(out)) {
      if (!field.startsWith("shipping.")) continue;
      delete out[field];
      out[field.replace("shipping.", "billing.")] ??= message;
    }
  }
  if (c.charge.type === "custom") {
    const amount = parseAmountInput(v.amountText);
    try { computeTotals(c.charge, amount ?? undefined); }
    catch (e) { if (e instanceof AmountError) out.customAmount = e.message; else throw e; }
  }
  return out;
}

/** Whether shipping is taken from the billing fields, which hides the shipping fields. */
const shippingFollowsBilling = (v: FormValues, c: PublicCheckout) =>
  v.shippingSameAsBilling && c.fields.billingAddress !== "off";

/** The field paths that have a control on screen for these values. */
export function visibleFieldPaths(v: FormValues, c: PublicCheckout): Set<string> {
  const paths = new Set<string>();
  const { fields } = c;
  if (c.charge.type === "custom") paths.add("customAmount");
  for (const f of ["email", "phone", "company", "poNumber", "orderId"] as const) if (fields[f] !== "off") paths.add(f);
  const billing = fields.billingAddress !== "off";
  const shipping = fields.shippingAddress !== "off";
  if (billing) for (const part of ADDRESS_PARTS) paths.add(`billing.${part}`);
  if (shipping) {
    if (billing) paths.add("shippingSameAsBilling");
    if (!shippingFollowsBilling(v, c)) for (const part of ADDRESS_PARTS) paths.add(`shipping.${part}`);
  }
  for (const f of fields.custom) paths.add(`custom.${f.id}`);
  for (const consent of c.content.consents) paths.add(`consents.${consent.id}`);
  return paths;
}
