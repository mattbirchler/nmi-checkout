import { z } from "zod";
import { checkCard } from "../shared/card";
import type { Charge, Ended, Plan, PublicPortal, Subscription } from "../shared/portal";
import type { Db, LinkRow, PortalRow } from "./db";
import { GatewayUnreachable, type Gateway } from "./gateway";
import type { Keys } from "./env";
import type { Links } from "./portalLinks";
import { brandOf } from "./subscriptions";

/*
  What a subscriber can do with the link they hold. Every handler starts from the token alone: it finds the
  link, the portal the link belongs to, and the keys of the workspace that owns the portal. The subscription
  is read from the gateway each time, so the page never shows a plan or a card that has since changed.
*/

export const LINK_GONE = "This link no longer works";
const ENDED = "This subscription has ended.";
const NOT_OFFERED = "This isn't available for this subscription.";
const UNREACHABLE = "We can't reach the payment system right now. Try again in a moment.";

type Answer = { status: number; body: unknown };
const refuse = (status: number, error: string): Answer => ({ status, body: { error } });
const invalid = (field: string, message: string): Answer => ({ status: 422, body: { errors: [{ field, message }] } });

type ManageDeps = {
  db: Db; gateway: Gateway; links: Links;
  keysOf: (workspaceId: string, mode: "test" | "live") => Keys | null;
  now: () => number;
};
type Found = { link: LinkRow; portal: PortalRow; keys: Keys };

const planSchema = z.object({ planId: z.string().trim().min(1).max(64) });
const cardSchema = z.object({ number: z.string().max(40), expMonth: z.string().max(4), expYear: z.string().max(4) });

export function createManage({ db, gateway, links, keysOf, now }: ManageDeps) {
  /** The link, its portal and the keys to act with. Null for anything that should look like no link at all. */
  function find(token: string): Found | null {
    const link = links.open(token);
    const portal = link ? db.getPortal(link.portalId) : null;
    const keys = portal ? keysOf(portal.workspaceId, portal.config.mode) : null;
    return link && portal && keys ? { link, portal, keys } : null;
  }

  const shell = ({ config }: PortalRow) =>
    ({ name: config.name, mode: config.mode, actions: config.actions, content: config.content, branding: config.branding });

  /** The payments to show: the gateway's for this subscription, and the first one when this app took it. */
  async function history({ link, portal, keys }: Found): Promise<Charge[] | null> {
    if (!portal.config.actions.history) return [];
    let charges: Charge[];
    try {
      charges = await gateway.listCharges(keys.securityKey, link.subscriptionId);
    } catch (e) {
      if (!(e instanceof GatewayUnreachable)) throw e;
      return null;
    }
    // The first payment of a subscription started on a checkout page is a sale made before the subscription
    // existed, so the gateway does not list it under the subscription. This app has its own record of it.
    const first = link.paymentId ? db.getPayment(link.paymentId) : null;
    if (first?.status === "paid" && !charges.some((c) => c.id === first.transactionId))
      charges = [...charges, {
        id: first.transactionId ?? first.id, date: first.createdAt, amount: first.amount, status: "paid",
        receiptUrl: `/c/${first.checkoutId}/success?payment=${first.id}`,
      }];
    return charges.sort((a, b) => b.date.localeCompare(a.date));
  }

  async function view(found: Found): Promise<PublicPortal> {
    const { link, portal, keys } = found;
    const ended = (): PublicPortal => ({ ...shell(portal), state: "ended", ended: link.ended });
    if (link.ended) return ended();
    const subscription = await gateway.getSubscription(keys.securityKey, link.subscriptionId);
    if (!subscription) return ended();
    const offered = portal.config.actions.switchPlan ? portal.config.plans : [];
    const [plans, charges] = await Promise.all([
      offered.length ? gateway.listPlans(keys.securityKey) : Promise.resolve([]),
      history(found),
    ]);
    return {
      ...shell(portal), state: "active", subscription,
      // In the portal's own order, and only those the account still has.
      plans: offered.flatMap((id) => plans.filter((p) => p.id === id)),
      history: charges,
    };
  }

  /**
    The page after a change the gateway has made. If the gateway cannot then be read, the change still happened,
    so the answer is the subscription as this server knows it now stands, not a failure the subscriber would
    retry. Payments are left as "could not be loaded" until the next visit.
  */
  async function changed(found: Found, known: Subscription, plans: Plan[]): Promise<Answer> {
    try {
      return { status: 200, body: await view(found) };
    } catch (e) {
      if (!(e instanceof GatewayUnreachable)) throw e;
      const offered = found.portal.config.actions.switchPlan ? found.portal.config.plans : [];
      const body: PublicPortal = {
        ...shell(found.portal), state: "active", subscription: known,
        plans: offered.flatMap((id) => plans.filter((p) => p.id === id)), history: null,
      };
      return { status: 200, body };
    }
  }

  /** Runs an action that needs a live subscription, turning the gateway being out of reach into one answer. */
  async function act(token: string, allowed: (p: PortalRow) => boolean, work: (found: Found, sub: Subscription) => Promise<Answer>): Promise<Answer> {
    const found = find(token);
    if (!found) return refuse(404, LINK_GONE);
    if (!allowed(found.portal)) return refuse(403, NOT_OFFERED);
    if (found.link.ended) return refuse(409, ENDED);
    try {
      const sub = await gateway.getSubscription(found.keys.securityKey, found.link.subscriptionId);
      return sub ? await work(found, sub) : refuse(409, ENDED);
    } catch (e) {
      if (!(e instanceof GatewayUnreachable)) throw e;
      return refuse(502, UNREACHABLE);
    }
  }

  return {
    /** The key a caller is rate limited under: the link when the token opens one, so guesses share one bucket. */
    limitKey: (token: string) => links.open(token)?.id ?? "unknown",

    async get(token: string): Promise<Answer> {
      const found = find(token);
      if (!found) return refuse(404, LINK_GONE);
      try {
        return { status: 200, body: await view(found) };
      } catch (e) {
        if (!(e instanceof GatewayUnreachable)) throw e;
        return refuse(502, UNREACHABLE);
      }
    },

    switchPlan: (token: string, body: unknown) => act(token, (p) => p.config.actions.switchPlan, async (found, sub) => {
      const parsed = planSchema.safeParse(body);
      const planId = parsed.success ? parsed.data.planId : "";
      // Only a plan the portal lists and the account still has. The subscriber's own plan is no change.
      if (!found.portal.config.plans.includes(planId) || planId === sub.plan.id) return invalid("planId", "Choose one of the plans offered");
      const plans = await gateway.listPlans(found.keys.securityKey);
      const plan = plans.find((p) => p.id === planId);
      if (!plan) return invalid("planId", "This plan is no longer offered");
      const r = await gateway.transact(found.keys.securityKey, { recurring: "update_subscription", subscription_id: sub.id, plan_id: planId });
      if (r.status !== "approved") return invalid("planId", "The plan could not be changed. Try again in a moment.");
      return changed(found, { ...sub, plan }, plans);
    }),

    changeCard: (token: string, body: unknown) => act(token, (p) => p.config.actions.changeCard, async (found, sub) => {
      const parsed = cardSchema.safeParse(body);
      if (!parsed.success) return invalid("number", "Enter a valid card number");
      const card = checkCard(parsed.data, new Date(now()));
      if (!card.ok) return { status: 422, body: { errors: card.errors } };
      // The number goes to the gateway and nowhere else: it is not stored, logged or sent back. The gateway's
      // own wording is not passed on either, since it can quote what it was sent.
      const r = await gateway.transact(found.keys.securityKey, { recurring: "update_subscription", subscription_id: sub.id, ccnumber: card.ccnumber, ccexp: card.ccexp });
      if (r.status !== "approved") return invalid("number", "This card could not be saved. Check the details and try again.");
      // Only what a card's mask shows, should the gateway not answer when asked for the card it now holds.
      const saved = { brand: brandOf(card.ccnumber), last4: card.ccnumber.slice(-4), exp: card.ccexp };
      return changed(found, { ...sub, card: saved }, []);
    }),

    cancel: (token: string) => act(token, (p) => p.config.actions.cancel, async (found, sub) => {
      const ended: Ended = {
        at: new Date(now()).toISOString(), planName: sub.plan.name, amount: sub.plan.amount, every: sub.plan.every, paidThrough: sub.nextChargeDate,
      };
      const r = await gateway.transact(found.keys.securityKey, { recurring: "delete_subscription", subscription_id: sub.id });
      if (r.status !== "approved") return refuse(502, "The subscription could not be cancelled. Try again in a moment.");
      // Saved only once the gateway has deleted it: from here the gateway knows nothing of this subscription.
      db.endLink(found.link.id, ended);
      return { status: 200, body: { ...shell(found.portal), state: "ended", ended } satisfies PublicPortal };
    }),
  };
}
