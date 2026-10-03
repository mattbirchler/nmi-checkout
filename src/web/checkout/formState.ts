import type { PublicCheckout } from "../../shared/public";
import { AmountError, computeTotals, parseAmountInput } from "../../shared/amount";
import { payBodySchema, validateSubmission } from "../../shared/submission";

export type Address = { address1: string; address2: string; city: string; state: string; zip: string; country: string };
export type FormValues = {
  name: string; email: string; phone: string; company: string;
  billing: Address; shipping: Address; shippingSameAsBilling: boolean;
  custom: Record<string, string | boolean>; consents: string[];
  amountText: string; saveCard: boolean; useSavedCard: boolean;
};

const emptyAddress = (): Address => ({ address1: "", address2: "", city: "", state: "", zip: "", country: "US" });

export function initialValues(c: PublicCheckout): FormValues {
  const preset = c.charge.type === "custom" ? c.charge.presets[0] : undefined;
  return {
    name: "", email: "", phone: "", company: "",
    billing: emptyAddress(), shipping: emptyAddress(),
    shippingSameAsBilling: c.fields.billingAddress !== "off",
    custom: {}, consents: [],
    amountText: preset ? (preset / 100).toFixed(2) : "",
    saveCard: false, useSavedCard: c.savedCard !== null,
  };
}

export function toPayBody(
  v: FormValues, c: PublicCheckout,
  extra: { attemptId: string; paymentToken?: string; card?: { brand: string; last4: string } },
): object {
  const useSaved = v.useSavedCard && c.savedCard !== null;
  const amount = c.charge.type === "custom" ? parseAmountInput(v.amountText) : null;
  return {
    attemptId: extra.attemptId,
    ...(useSaved ? { useSavedCard: true } : { paymentToken: extra.paymentToken, card: extra.card }),
    saveCard: !useSaved && c.offerSave && v.saveCard,
    ...(amount !== null ? { customAmount: amount } : {}),
    name: v.name, email: v.email, phone: v.phone, company: v.company,
    billing: v.billing,
    shipping: v.shippingSameAsBilling && c.fields.billingAddress !== "off" ? v.billing : v.shipping,
    custom: v.custom, consents: v.consents,
  };
}

export function fieldErrors(v: FormValues, c: PublicCheckout): Record<string, string> {
  const body = payBodySchema.parse(toPayBody(v, c, { attemptId: "00000000-0000-4000-8000-000000000000", paymentToken: "x" }));
  const config = { fields: c.fields, content: c.content, customer: { vaultId: null, offerSave: c.offerSave } };
  const out: Record<string, string> = {};
  for (const e of validateSubmission(config, body, c.savedCard !== null)) {
    if (e.field !== "payment") out[e.field] = e.message;
  }
  if (c.charge.type === "custom") {
    const amount = parseAmountInput(v.amountText);
    try { computeTotals(c.charge, amount ?? undefined); }
    catch (e) { if (e instanceof AmountError) out.customAmount = e.message; else throw e; }
  }
  return out;
}
