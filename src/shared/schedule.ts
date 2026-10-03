import { formatMoney } from "./amount";
import type { Charge } from "./config";

type Interval = "week" | "month" | "year";
type Subscription = Extract<Charge, { type: "subscription" }>;

/**
  Whether a charge is taken again after today. A subscription set to exactly one payment is not: the server takes
  one sale and creates no schedule, so the page, the builder and the receipt all present it as a single payment.
*/
export function recurs(charge: Charge): boolean {
  return charge.type === "subscription" && charge.payments !== 1;
}

/** The line under a subscription's amount: what follows today's payment. Zero payments means until cancelled. */
export function scheduleNote(charge: Subscription): string {
  if (charge.payments === 1) return "1 payment in total";
  const then = `Then ${formatMoney(charge.amount)} every ${charge.interval}`;
  return charge.payments > 0 ? `${then} for ${charge.payments} payments in total` : then;
}

function addMonths(d: Date, n: number): Date {
  const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d.getUTCDate(), lastDay));
  return first;
}

export function nextBillingDate(interval: Interval, from: Date): Date {
  if (interval === "week") return new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() + 7));
  return addMonths(from, interval === "month" ? 1 : 12);
}

export function gatewayDate(d: Date): string {
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

export function frequencyParams(interval: Interval, from: Date): Record<string, string> {
  if (interval === "week") return { day_frequency: "7" };
  return {
    month_frequency: interval === "month" ? "1" : "12",
    day_of_month: String(from.getUTCDate()),
  };
}
