import type { Charge } from "../shared/config";
import { toGatewayAmount, type Totals } from "../shared/amount";

/** One line of a sale as the gateway takes it for Level III: what was bought, how many, and at what price. Amounts in cents. */
export type LineItem = {
  productCode: string; description: string; commodityCode: string; unitOfMeasure: string;
  unitCost: number; quantity: number;
  /** Unit cost times quantity. Tax is not part of it. */
  total: number;
  tax: number;
};

/** `total` cents shared among `weights` in proportion, so that the shares add up to exactly `total`. */
function spread(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  // With nothing to go by (every line is free), the lines share alike.
  const w = sum > 0 ? weights : weights.map(() => 1), all = sum > 0 ? sum : weights.length;
  const shares = w.map((x) => Math.floor(total * x / all));
  let left = total - shares.reduce((a, b) => a + b, 0);
  // The cents lost to rounding go to the lines that lost the most.
  const order = w.map((x, i) => ({ i, lost: total * x / all - shares[i]! })).sort((a, b) => b.lost - a.lost || a.i - b.i);
  for (const { i } of order) { if (left-- <= 0) break; shares[i]!++; }
  return shares;
}

/**
  The lines of a sale. A list of items gives one line each. Any other charge is one line for the whole amount,
  since a card network that reads line items expects at least one.

  Each line's tax is the tax its own product carries plus its part of the order's tax: the part the merchant
  named for it, or, when no line was given one, its share by price.
*/
export function lineItems(charge: Charge, totals: Totals): LineItem[] {
  if (charge.type !== "items") {
    const amount = totals.subtotal;
    return [{
      productCode: "001", description: totals.lines[0]?.label ?? "Payment", commodityCode: "", unitOfMeasure: "EACH",
      unitCost: amount, quantity: 1, total: amount, tax: 0,
    }];
  }
  const amounts = charge.items.map((item) => item.unitAmount * item.quantity);
  const named = charge.items.some((item) => item.taxAmount !== undefined);
  const shared = named ? charge.items.map((item) => item.taxAmount ?? 0) : spread(charge.tax, amounts);
  return charge.items.map((item, i) => ({
    // A line always has a code: the merchant's own, the product's SKU, or its place in the order.
    productCode: item.productCode || item.sku || String(i + 1).padStart(3, "0"),
    description: item.name, commodityCode: item.commodityCode ?? "", unitOfMeasure: item.unitOfMeasure || "EACH",
    unitCost: item.unitAmount, quantity: item.quantity, total: amounts[i]!,
    tax: shared[i]! + (item.unitTax ?? 0) * item.quantity,
  }));
}

/** The lines as the gateway's numbered Level III fields, counted from 1. */
export function lineItemParams(lines: readonly LineItem[]): Record<string, string> {
  const p: Record<string, string> = {};
  lines.forEach((line, i) => {
    const n = i + 1;
    p[`item_product_code_${n}`] = line.productCode;
    p[`item_description_${n}`] = line.description;
    if (line.commodityCode) p[`item_commodity_code_${n}`] = line.commodityCode;
    p[`item_unit_of_measure_${n}`] = line.unitOfMeasure;
    p[`item_unit_cost_${n}`] = toGatewayAmount(line.unitCost);
    p[`item_quantity_${n}`] = String(line.quantity);
    p[`item_total_amount_${n}`] = toGatewayAmount(line.total);
    p[`item_tax_amount_${n}`] = toGatewayAmount(line.tax);
    // The rate the tax works out to on this line, as 8.25 for 8.25%.
    p[`item_tax_rate_${n}`] = line.total > 0 ? (line.tax / line.total * 100).toFixed(2) : "0.00";
  });
  return p;
}
