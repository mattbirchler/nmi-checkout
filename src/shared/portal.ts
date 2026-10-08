import { z } from "zod";
import { branding, optionalLink, text, type FieldError } from "./config";

/**
  A subscription portal: the page a subscriber manages their subscription on. These are the settings every
  subscriber of the portal shares. Which subscription a visitor sees is decided by the link they hold.
*/
export const portalConfigSchema = z.object({
  name: text(80).min(1, "Enter a name"),
  mode: z.enum(["test", "live"]).default("test"),
  /** What a subscriber may do. The server refuses an action that is off, whatever the page shows. */
  actions: z.object({
    switchPlan: z.boolean().default(true), changeCard: z.boolean().default(true),
    cancel: z.boolean().default(true), history: z.boolean().default(true),
  }).default({}),
  /** The gateway's saved plans a subscriber may move between, by plan ID. */
  plans: z.array(z.string().trim().min(1, "Enter a plan ID").max(64)).max(12, "You can offer up to 12 plans").default([]),
  content: z.object({
    headline: text(80).default(""),
    description: text(300).default(""),
    /** A way back to the merchant's own site, and what the link says. */
    returnUrl: optionalLink,
    returnLabel: text(40).default(""),
  }).default({}),
  branding,
}).superRefine((c, ctx) => {
  const seen = new Set<string>();
  c.plans.forEach((id, i) => {
    if (seen.has(id)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["plans", i], message: "This plan is already listed" });
    seen.add(id);
  });
});
export type PortalConfig = z.infer<typeof portalConfigSchema>;

export function parsePortal(input: unknown): { ok: true; config: PortalConfig } | { ok: false; errors: FieldError[] } {
  const r = portalConfigSchema.safeParse(input);
  if (r.success) return { ok: true, config: r.data };
  return { ok: false, errors: r.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })) };
}

/** A gateway plan. `amount` is in cents. `payments` is how many it takes in all, or null for until cancelled. */
export type Plan = { id: string; name: string; amount: number; every: { unit: "day" | "month"; count: number }; payments: number | null };
/** A subscription as the gateway reports it. `nextChargeDate` is YYYY-MM-DD. `card.exp` is MMYY. */
export type Subscription = {
  id: string; plan: Plan; nextChargeDate: string | null; completedPayments: number;
  card: { brand: string | null; last4: string | null; exp: string | null };
  email: string | null;
};
/** One past payment. `date` is an ISO timestamp. `receiptUrl` is set for a payment this app took itself. */
export type Charge = { id: string; date: string; amount: number; status: "paid" | "declined" | "refunded"; receiptUrl: string | null };
/** What was true when the subscriber cancelled here, kept because the gateway then forgets the subscription. */
export type Ended = { at: string; planName: string; amount: number; every: Plan["every"]; paidThrough: string | null };

type Shell = Pick<PortalConfig, "name" | "mode" | "actions" | "content" | "branding">;
/** What the subscriber's page is given. `history` is null when it could not be loaded. */
export type PublicPortal = Shell & (
  | { state: "active"; subscription: Subscription; plans: Plan[]; history: Charge[] | null }
  | { state: "ended"; ended: Ended | null }
);

export function describeEvery(plan: Pick<Plan, "every">): string {
  const { unit, count } = plan.every;
  if (unit === "month" && count === 1) return "every month";
  if (unit === "month" && count === 12) return "every year";
  if (unit === "day" && count === 7) return "every week";
  return `every ${count} ${unit}s`;
}
