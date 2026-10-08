import { formatMoney } from "../../shared/amount";
import { describeEvery, type Plan } from "../../shared/portal";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** `2026-11-07`, or the date part of a timestamp, as "7 November 2026". Read as written, with no time zone applied. */
export function formatDay(date: string | null): string {
  const m = date?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : "";
}
/** The gateway's MMYY as MM/YY. */
export const formatExp = (exp: string | null): string => (exp && /^\d{4}$/.test(exp) ? `${exp.slice(0, 2)}/${exp.slice(2)}` : "");
export const priceLine = (plan: Pick<Plan, "amount" | "every">): string => `${formatMoney(plan.amount)} ${describeEvery(plan)}`;
/** A plan a checkout made has no name of its own. */
export const planTitle = (plan: Pick<Plan, "name">): string => plan.name || "Subscription";

/**
  An expiry as it is typed, "MM / YY": digits only, with the slash put in after the month. A whole year is
  kept ("11 / 2030"), and a month given without its zero gets one, since a browser filling the field in or a
  paste can carry either.
*/
export function shapeExp(text: string): string {
  const digits = (s: string) => s.replace(/\D/g, "");
  let month: string, year: string;
  if (text.includes("/")) {
    const [before = "", after = ""] = text.split("/");
    month = digits(before).slice(0, 2);
    year = digits(after).slice(0, 4);
    if (month.length === 1 && year) month = `0${month}`;
  } else {
    const d = digits(text).slice(0, 6);
    // No month starts with 2 to 9, so that digit is the whole month.
    const short = d[0]! > "1";
    month = short ? `0${d[0]}` : d.slice(0, 2);
    year = d.slice(short ? 1 : 2, short ? 5 : 6);
    if (!d) month = "";
  }
  return year ? `${month} / ${year}` : month;
}
