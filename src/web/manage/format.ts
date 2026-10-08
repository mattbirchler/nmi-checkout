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
