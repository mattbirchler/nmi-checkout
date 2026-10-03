import { computeTotals, formatMoney } from "../../shared/amount";
import type { Charge } from "../../shared/config";
import { recurs } from "../../shared/schedule";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** One line a merchant reads on a checkout's card: what the customer pays. */
export function describeCharge(charge: Charge): string {
  switch (charge.type) {
    case "fixed":
      return `${formatMoney(charge.amount)} one time`;
    case "items": {
      const count = charge.items.reduce((sum, item) => sum + item.quantity, 0);
      return `${plural(count, "item")}, ${formatMoney(computeTotals(charge).total)}`;
    }
    case "custom":
      return `Customer chooses, from ${formatMoney(charge.minimum)}`;
    case "subscription": {
      // One payment is charged once and never again, so it is not described as "per month".
      if (!recurs(charge)) return `${formatMoney(charge.amount)}, 1 payment`;
      const base = `${formatMoney(charge.amount)} per ${charge.interval}`;
      return charge.payments > 0 ? `${base}, ${plural(charge.payments, "payment")}` : base;
    }
  }
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "Edited 5 minutes ago". After a week it gives the date, which says more than a count of days. */
export function describeEdited(iso: string, now: Date = new Date()): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return "";
  const elapsed = now.getTime() - then.getTime();
  if (elapsed < MINUTE) return "Edited just now";
  if (elapsed < HOUR) return `Edited ${plural(Math.floor(elapsed / MINUTE), "minute")} ago`;
  if (elapsed < DAY) return `Edited ${plural(Math.floor(elapsed / HOUR), "hour")} ago`;
  if (elapsed < 7 * DAY) return `Edited ${plural(Math.floor(elapsed / DAY), "day")} ago`;
  const date = then.toLocaleDateString("en-US", {
    month: "short", day: "numeric",
    ...(then.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
  return `Edited ${date}`;
}

const PER = { week: "wk", month: "mo", year: "yr" } as const;
const compactUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
const wholeUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

/** An amount in as few characters as will do: "$485", "$48.50", "$1,235", "$12.5K". */
function shortMoney(cents: number): string {
  if (cents >= 1_000_000) return compactUsd.format(cents / 100);
  if (cents >= 100_000 || cents % 100 === 0) return wholeUsd.format(cents / 100);
  return formatMoney(cents);
}

/** The amount a customer would see first, short enough for a checkout's miniature. */
export function thumbAmount(charge: Charge): { amount: string; per?: string } {
  switch (charge.type) {
    case "fixed": return { amount: shortMoney(charge.amount) };
    case "items": return { amount: shortMoney(computeTotals(charge).total) };
    case "custom": return { amount: shortMoney(charge.presets[0] ?? charge.minimum) };
    case "subscription": return recurs(charge) ? { amount: shortMoney(charge.amount), per: PER[charge.interval] } : { amount: shortMoney(charge.amount) };
  }
}
