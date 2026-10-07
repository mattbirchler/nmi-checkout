import type { FieldError } from "../shared/config";
import { itemFor, sellable, type Product } from "../shared/products";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The line items of a checkout as it was sent, before anything has checked it. Null when it has none. */
function rawItems(raw: unknown): unknown[] | null {
  if (!isObject(raw) || !isObject(raw.charge) || raw.charge.type !== "items") return null;
  return Array.isArray(raw.charge.items) ? raw.charge.items : null;
}

const named = (item: unknown): item is Record<string, unknown> & { sku: string } =>
  isObject(item) && typeof item.sku === "string" && item.sku.trim() !== "";
/** An item that names a product and leaves its name or price to Product Manager. */
const incomplete = (item: unknown) => named(item) && (item.name === undefined || item.unitAmount === undefined);

/** Whether a checkout as sent has an item that only Product Manager can complete. */
export const needsProducts = (raw: unknown): boolean => rawItems(raw)?.some(incomplete) ?? false;

/**
  Completes each item that names a product by its SKU alone, so a request can say `{ "sku": "MUG-1", "quantity": 2 }`
  and no more. An item that also carries its own name and price is left as sent. A SKU that Product Manager
  does not have, or has in another currency, is an error on that item. `raw` is not changed.
*/
export function fillLinkedItems(raw: unknown, products: readonly Product[]): { ok: true; value: unknown } | { ok: false; errors: FieldError[] } {
  const items = rawItems(raw);
  if (!items) return { ok: true, value: raw };
  const bySku = new Map(products.map((p) => [p.sku, p]));
  const errors: FieldError[] = [];
  const filled = items.map((item, i) => {
    if (!incomplete(item) || !named(item)) return item;
    const p = bySku.get(item.sku.trim());
    if (!p) { errors.push({ field: `charge.items.${i}.sku`, message: "No product in Product Manager has this SKU" }); return item; }
    if (!sellable(p)) { errors.push({ field: `charge.items.${i}.sku`, message: "This product is not priced in US dollars" }); return item; }
    return { ...itemFor(p), ...(item.quantity === undefined ? {} : { quantity: item.quantity }) };
  });
  if (errors.length) return { ok: false, errors };
  const whole = raw as Record<string, unknown> & { charge: Record<string, unknown> };
  return { ok: true, value: { ...whole, charge: { ...whole.charge, items: filled } } };
}
