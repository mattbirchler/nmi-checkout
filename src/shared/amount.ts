import type { Charge } from "./config";
import { productTax } from "./products";

export type Totals = {
  lines: { label: string; detail?: string; amount: number }[];
  subtotal: number;
  tax: number;
  shipping: number;
  total: number;
};

export class AmountError extends Error {}

/** The most a single charge may be, in cents. */
export const MAX_AMOUNT = 99_999_999;
const MAX = MAX_AMOUNT;

export function computeTotals(charge: Charge, customAmount?: number): Totals {
  const flat = (label: string, amount: number): Totals => ({
    lines: [{ label, amount }], subtotal: amount, tax: 0, shipping: 0, total: amount,
  });

  switch (charge.type) {
    case "fixed":
      return flat(charge.description || "Payment", charge.amount);
    case "subscription":
      return flat(charge.description || "Subscription", charge.amount);
    case "custom": {
      if (customAmount === undefined || !Number.isInteger(customAmount))
        throw new AmountError("Enter an amount");
      if (customAmount < charge.minimum)
        throw new AmountError(`The minimum amount is ${formatMoney(charge.minimum)}`);
      if (customAmount > MAX) throw new AmountError("That amount is too large");
      return flat(charge.description || "Payment", customAmount);
    }
    case "items": {
      const lines = charge.items.map((i) => ({
        label: i.name,
        ...(i.quantity > 1 ? { detail: `Qty ${i.quantity}` } : {}),
        amount: i.unitAmount * i.quantity,
      }));
      const subtotal = lines.reduce((s, l) => s + l.amount, 0);
      // Tax is the merchant's own figure plus whatever each linked product carries.
      const tax = charge.tax + productTax(charge.items);
      const total = subtotal + tax + charge.shipping;
      if (total < 1) throw new AmountError("The total must be more than zero");
      if (total > MAX) throw new AmountError("That amount is too large");
      return { lines, subtotal, tax, shipping: charge.shipping, total };
    }
  }
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export const formatMoney = (cents: number) => usd.format(cents / 100);
export const toGatewayAmount = (cents: number) => (cents / 100).toFixed(2);

export function parseAmountInput(input: string): number | null {
  const cleaned = input.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, frac = ""] = cleaned.split(".");
  const value = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return value > MAX ? null : value;
}
