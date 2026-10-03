import { computeTotals, formatMoney } from "../../shared/amount";
import type { Charge } from "../../shared/config";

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
