type Interval = "week" | "month" | "year";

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
