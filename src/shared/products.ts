import type { Charge } from "./config";

/**
  A product from the gateway's Product Manager, as this app uses it. `unitAmount` is the product's cost less its
  discount and `unitTax` is its tax, both for one unit and in cents.
*/
export type Product = {
  sku: string; name: string; unitAmount: number; unitTax: number;
  /** ISO 4217. Only US dollar products can be put on a checkout. */
  currency: string;
  imageUrl: string | null;
};

export const sellable = (p: Product) => p.currency === "USD";

type Items = Extract<Charge, { type: "items" }>;
export type Item = Items["items"][number];

/** A product as the line item it makes. The copy of its name and prices is what the checkout falls back on. */
export const itemFor = (p: Product, quantity = 1): Item => ({
  name: p.name, unitAmount: p.unitAmount, quantity, sku: p.sku, ...(p.unitTax ? { unitTax: p.unitTax } : {}),
});

/** The tax that linked products bring with them, in cents, on top of the tax the merchant typed. */
export const productTax = (items: readonly Pick<Item, "unitTax" | "quantity">[]): number =>
  items.reduce((sum, item) => sum + (item.unitTax ?? 0) * item.quantity, 0);

export const hasLinkedItems = (charge: Charge): charge is Items =>
  charge.type === "items" && charge.items.some((item) => item.sku !== undefined);

/**
  The charge with each linked item brought up to date from Product Manager: its name, price and tax are the
  product's own as they are now. An item whose product is not in the list (deleted, or no longer in dollars)
  keeps the copy it was saved with, and so does every linked item when there is no list to go on. The same
  charge is returned when nothing changes.
*/
export function linkItems<C extends Charge>(charge: C, products: readonly Product[] | null): C {
  if (!products || !hasLinkedItems(charge)) return charge;
  const bySku = new Map(products.filter(sellable).map((p) => [p.sku, p]));
  let changed = false;
  const items = charge.items.map((item) => {
    const p = item.sku === undefined ? undefined : bySku.get(item.sku);
    if (!p) return item;
    if (item.name === p.name && item.unitAmount === p.unitAmount && (item.unitTax ?? 0) === p.unitTax) return item;
    changed = true;
    const { unitTax: _old, ...rest } = item;
    return { ...rest, name: p.name, unitAmount: p.unitAmount, ...(p.unitTax ? { unitTax: p.unitTax } : {}) };
  });
  return changed ? { ...charge, items } : charge;
}
