import type { Charge, Plan, Subscription } from "../shared/portal";

/*
  The gateway's Query API answers in XML. These read the three reports the portal needs. They take what is
  there and nothing else: a missing field is empty, never a guess.
*/

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
/** Text as it was before the gateway escaped it for XML. One pass, so "&amp;lt;" comes back as "&lt;". */
const unescape = (text: string): string => text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos));/gi, (whole, dec, hex, name) => {
  if (name) return NAMED[name.toLowerCase()]!;
  const code = dec ? Number(dec) : parseInt(hex, 16);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
});
const field = (xml: string, tag: string): string => unescape(xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1]?.trim() ?? "");
/** Each `<tag ...>...</tag>` block at any depth, in order. */
const blocks = (xml: string, tag: string): string[] => xml.match(new RegExp(`<${tag}[ >][\\s\\S]*?</${tag}>`, "g")) ?? [];
const cents = (amount: string): number => {
  const n = Math.round(Math.abs(Number(amount)) * 100);
  return Number.isSafeInteger(n) ? n : 0;
};
const count = (text: string): number => (/^\d+$/.test(text) ? Number(text) : 0);

/** The gateway masks a card as its first digit, x's, and its last four. The first digit names the network. */
export function brandOf(mask: string): string | null {
  return ({ "3": "amex", "4": "visa", "5": "mastercard", "2": "mastercard", "6": "discover" } as Record<string, string>)[mask[0] ?? ""] ?? null;
}

function toPlan(xml: string): Plan {
  const months = count(field(xml, "month_frequency"));
  const payments = field(xml, "plan_payments");
  return {
    id: field(xml, "plan_id"), name: field(xml, "plan_name"), amount: cents(field(xml, "plan_amount")),
    every: months > 0 ? { unit: "month", count: months } : { unit: "day", count: count(field(xml, "day_frequency")) || 1 },
    // The two reports spell "until canceled" differently. Anything that is not a number means no end.
    payments: /^\d+$/.test(payments) && Number(payments) > 0 ? Number(payments) : null,
  };
}

export function parseSubscriptions(xml: string): Subscription[] {
  return blocks(xml, "subscription").map((b) => {
    const mask = field(b, "cc_number");
    return {
      id: field(b, "subscription_id"), plan: toPlan(blocks(b, "plan")[0] ?? ""),
      nextChargeDate: /^\d{4}-\d{2}-\d{2}$/.test(field(b, "next_charge_date")) ? field(b, "next_charge_date") : null,
      completedPayments: count(field(b, "completed_payments")),
      card: { brand: mask ? brandOf(mask) : null, last4: mask ? mask.slice(-4) : null, exp: field(b, "cc_exp") || null },
      email: field(b, "email") || null,
    };
  }).filter((s) => s.id !== "");
}

export function parsePlans(xml: string): Plan[] {
  return blocks(xml, "plan").map(toPlan).filter((p) => p.id !== "");
}

/** `20260807120000`, which the gateway gives in UTC, as an ISO timestamp. */
const isoDate = (d: string): string =>
  /^\d{14}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${d.slice(8, 10)}:${d.slice(10, 12)}:${d.slice(12, 14)}Z` : "";

/** A subscription's payments, newest first. A transaction with no sale in it (a card check, say) is not a payment. */
export function parseCharges(xml: string): Charge[] {
  const charges: Charge[] = [];
  for (const t of blocks(xml, "transaction")) {
    const actions = blocks(t, "action").map((a) => ({
      type: field(a, "action_type"), amount: field(a, "amount"), date: field(a, "date"), ok: field(a, "success") === "1",
    }));
    const sale = actions.find((a) => a.type === "sale");
    if (!sale || !isoDate(sale.date)) continue;
    const refunded = actions.some((a) => a.type === "refund" && a.ok);
    charges.push({
      id: field(t, "transaction_id"), date: isoDate(sale.date), amount: cents(sale.amount),
      status: !sale.ok ? "declined" : refunded ? "refunded" : "paid", receiptUrl: null,
    });
  }
  return charges.sort((a, b) => b.date.localeCompare(a.date));
}
