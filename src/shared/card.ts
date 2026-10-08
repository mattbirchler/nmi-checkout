import type { FieldError } from "./config";

/** The check digit every card number carries. */
function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

export type CardInput = { number: string; expMonth: string; expYear: string };

/**
  A typed card number and expiry, checked and put in the form the gateway takes (`ccexp` is MMYY). The page runs
  this before sending and the server runs it again. Spaces and dashes in the number are how people type it.
*/
export function checkCard(input: CardInput, now: Date):
  | { ok: true; ccnumber: string; ccexp: string } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const ccnumber = String(input.number ?? "").replace(/[\s-]/g, "");
  if (!/^\d{13,19}$/.test(ccnumber) || !luhn(ccnumber)) errors.push({ field: "number", message: "Enter a valid card number" });

  const month = Number(String(input.expMonth ?? "").trim());
  const rawYear = String(input.expYear ?? "").trim();
  const year = /^\d{2}$/.test(rawYear) ? 2000 + Number(rawYear) : /^\d{4}$/.test(rawYear) ? Number(rawYear) : NaN;
  if (!Number.isInteger(month) || month < 1 || month > 12 || Number.isNaN(year))
    errors.push({ field: "exp", message: "Enter the expiry as MM / YY" });
  else if (year < now.getUTCFullYear() || (year === now.getUTCFullYear() && month < now.getUTCMonth() + 1))
    errors.push({ field: "exp", message: "This card has expired" });

  if (errors.length) return { ok: false, errors };
  return { ok: true, ccnumber, ccexp: `${String(month).padStart(2, "0")}${String(year % 100).padStart(2, "0")}` };
}
