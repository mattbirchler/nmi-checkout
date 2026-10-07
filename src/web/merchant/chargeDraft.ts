import { parseConfig, type Charge } from "../../shared/config";

type ChargeType = Charge["type"];

const MAX_AMOUNT = 99_999_999;
const DEFAULT_AMOUNT = 2500;
const DEFAULT_PRESETS = [1000, 2500, 5000];
const ITEM_NAME_MAX = 120;

const chargeable = (amount: number) => Number.isInteger(amount) && amount >= 1 && amount <= MAX_AMOUNT;

/** Whether a checkout with this charge could be saved. The configuration's own rules decide, totals included. */
const saveable = (charge: Charge): boolean => parseConfig({ name: "x", charge }).ok;

/** The single amount a charge comes to, where it has one worth carrying to another type. */
function amountOf(charge: Charge): number {
  const amount = (() => {
    switch (charge.type) {
      case "fixed":
      case "subscription":
        return charge.amount;
      case "items":
        return charge.items.reduce((sum, item) => sum + (item.unitAmount + (item.unitTax ?? 0)) * item.quantity, 0) + charge.tax + charge.shipping;
      case "custom":
        return charge.presets[0] ?? DEFAULT_AMOUNT;
    }
  })();
  return chargeable(amount) ? amount : DEFAULT_AMOUNT;
}

/** What the charge is for. Line items only have one answer when there is a single item. */
function descriptionOf(charge: Charge): string {
  if (charge.type !== "items") return charge.description;
  return charge.items.length === 1 ? charge.items[0]!.name.trim() : "";
}

/** A charge of a type the merchant has not set up yet, keeping what they already entered where it still applies. */
function defaultFor(type: ChargeType, from: Charge): Charge {
  const amount = amountOf(from);
  const description = descriptionOf(from);
  switch (type) {
    case "fixed":
      return { type, amount, description };
    case "items":
      return { type, items: [{ name: description.slice(0, ITEM_NAME_MAX).trim() || "Item", unitAmount: amount, quantity: 1 }], tax: 0, shipping: 0 };
    case "custom":
      return { type, minimum: 100, presets: [...DEFAULT_PRESETS], description };
    case "subscription":
      return { type, amount, interval: "month", payments: 0, description };
  }
}

/**
 * Remembers each charge type as the merchant left it, for as long as the builder is open, so trying another
 * type and coming back loses nothing. Only one of them is ever saved: the one in the configuration.
 */
export function chargeDrafts(initial: Charge) {
  const seen = new Map<ChargeType, Charge>();
  let type = initial.type;
  seen.set(type, structuredClone(initial));

  return {
    current: (): Charge => structuredClone(seen.get(type)!),
    /**
     * Call with the charge as it now stands, before switching away from it. A charge that could not be saved
     * (an amount half typed, a quantity of 0, a total of nothing) is not kept: the checkout's saved charge
     * stands in when it is of the same type, and otherwise the last one of that type that was kept stays.
     */
    remember(charge: Charge, saved?: Charge): void {
      type = charge.type;
      if (saveable(charge)) seen.set(type, structuredClone(charge));
      else if (saved?.type === type) seen.set(type, structuredClone(saved));
    },
    /** The charge of this type as it was left, or a new one built from the current charge. */
    switchTo(next: ChargeType): Charge {
      if (!seen.has(next)) seen.set(next, defaultFor(next, seen.get(type)!));
      type = next;
      return structuredClone(seen.get(next)!);
    },
  };
}

export type ChargeDrafts = ReturnType<typeof chargeDrafts>;
