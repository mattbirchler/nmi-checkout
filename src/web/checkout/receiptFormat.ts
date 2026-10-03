import type { Receipt } from "../../shared/public";
import { surchargeLabel } from "./surchargeState";

const LONG_DATE = { month: "long", day: "numeric", year: "numeric" } as const;
const utcDate = new Intl.DateTimeFormat("en-US", { ...LONG_DATE, timeZone: "UTC" });

/** "October 3, 2026" in the reader's time zone, for the moment the payment was made. */
export function formatPaidAt(iso: string): string | null {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : new Intl.DateTimeFormat("en-US", LONG_DATE).format(date);
}

/** "November 3, 2026" for a YYYY-MM-DD calendar date. Read as UTC so it never shifts a day. */
export function formatCalendarDate(day: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : utcDate.format(date);
}

export type SummaryRow = { label: string; amount: number; kind: "sub" | "total" };

/**
 * The rows under the receipt's lines. Tax and shipping each get a row when they are not zero, with the
 * subtotal above them, and a surcharge gets its row just above the total. A single line with none of these
 * needs no total: the amount is already the page's headline. A receipt from before surcharging has no surcharge fields.
 */
export function summaryRows(
  r: Pick<Receipt, "lines" | "subtotal" | "tax" | "shipping" | "amount"> & Partial<Pick<Receipt, "surcharge" | "surchargePercent">>,
): SummaryRow[] {
  if (r.lines.length === 0) return [];
  const extras = r.tax > 0 || r.shipping > 0;
  const surcharge = r.surcharge ?? 0;
  const rows: SummaryRow[] = [];
  if (extras) rows.push({ label: "Subtotal", amount: r.subtotal, kind: "sub" });
  if (r.tax > 0) rows.push({ label: "Tax", amount: r.tax, kind: "sub" });
  if (r.shipping > 0) rows.push({ label: "Shipping", amount: r.shipping, kind: "sub" });
  if (surcharge > 0) rows.push({ label: surchargeLabel(r.surchargePercent ?? null), amount: surcharge, kind: "sub" });
  if (extras || surcharge > 0 || r.lines.length > 1) rows.push({ label: "Total", amount: r.amount, kind: "total" });
  return rows;
}
