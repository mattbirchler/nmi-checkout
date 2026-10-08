import type { Plan, PortalConfig, PublicPortal } from "../../../shared/portal";

const STAND_IN: Plan = { id: "sample", name: "Monthly membership", amount: 2900, every: { unit: "month", count: 1 }, payments: null };
const day = (d: Date) => d.toISOString().slice(0, 10);
const monthsFrom = (d: Date, n: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, d.getUTCDate(), 12));

/**
  A made-up subscriber for the builder's preview: on the first plan the portal offers (or a stand-in when it
  offers none), with a card and two payments. Nothing here comes from a real subscription.
*/
export function samplePortal(config: PortalConfig, accountPlans: Plan[], now: Date = new Date()): PublicPortal {
  const offered = config.plans.flatMap((id) => accountPlans.filter((p) => p.id === id));
  const plan = offered[0] ?? STAND_IN;
  return {
    name: config.name, mode: config.mode, actions: config.actions, content: config.content, branding: config.branding,
    state: "active",
    subscription: {
      id: "sample", plan, nextChargeDate: day(monthsFrom(now, 1)), completedPayments: 2,
      card: { brand: "visa", last4: "4242", exp: "1029" }, email: null,
    },
    plans: config.actions.switchPlan ? offered : [],
    history: config.actions.history ? [0, -1].map((n, i) => ({
      id: `sample-${i}`, date: monthsFrom(now, n).toISOString(), amount: plan.amount, status: "paid" as const, receiptUrl: null,
    })) : [],
  };
}
