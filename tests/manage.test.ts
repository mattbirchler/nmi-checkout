import { test, expect, afterEach, spyOn } from "bun:test";
import { startTestServer, stubGateway, json } from "./helpers";
import type { Plan, Subscription } from "../src/shared/portal";

let s: ReturnType<typeof startTestServer>;
afterEach(() => s?.stop());

const GOLD: Plan = { id: "gold", name: "Gold", amount: 2900, every: { unit: "month", count: 1 }, payments: null };
const SILVER: Plan = { id: "silver", name: "Silver", amount: 1500, every: { unit: "month", count: 1 }, payments: null };
const HIDDEN: Plan = { id: "staff", name: "Staff", amount: 100, every: { unit: "month", count: 1 }, payments: null };
const SUB: Subscription = {
  id: "777", plan: GOLD, nextChargeDate: "2026-11-07", completedPayments: 1,
  card: { brand: "visa", last4: "1111", exp: "1029" }, email: "ada@example.com",
};

/** A server with one subscription, a portal over it, and a link. Returns the token. */
async function open(portal: object = {}) {
  s = startTestServer();
  s.gateway.subscriptions = [structuredClone(SUB)];
  s.gateway.plans = [GOLD, SILVER, HIDDEN];
  const made = await (await fetch(`${s.url}/api/portals`, json("POST", { name: "Members", plans: ["gold", "silver"], ...portal }))).json() as any;
  const link = await (await fetch(`${s.url}/api/portals/${made.id}/links`, json("POST", { subscriptionId: "777" }))).json() as any;
  return { token: link.url.split("/m/")[1] as string, portalId: made.id as string, linkId: link.id as string };
}
const get = async (token: string) => { const r = await fetch(`${s.url}/api/manage/${token}`); return { status: r.status, body: await r.json() as any }; };
const post = async (token: string, action: string, body: unknown = {}) => {
  const r = await fetch(`${s.url}/api/manage/${token}/${action}`, json("POST", body));
  return { status: r.status, body: await r.json() as any };
};

test("the page is given the subscription, the plans it may switch to, and its payments", async () => {
  const { token } = await open();
  s.gateway.charges["777"] = [{ id: "t1", date: "2026-10-07T12:00:00Z", amount: 2900, status: "paid", receiptUrl: null }];
  const { status, body } = await get(token);
  expect(status).toBe(200);
  expect(body.state).toBe("active");
  expect(body.subscription).toEqual(SUB);
  // Only the plans the portal lists, never the whole account's.
  expect(body.plans.map((p: Plan) => p.id)).toEqual(["gold", "silver"]);
  expect(body.history).toHaveLength(1);
  // Nothing of the portal's private settings or the link's token.
  expect(JSON.stringify(body)).not.toContain(token);
  expect(body.plans).not.toContainEqual(HIDDEN);
});

test("a bad token, a revoked link and a deleted portal all get the same answer", async () => {
  const { token, portalId, linkId } = await open();
  const wrong = await get("not-a-token");
  expect(wrong).toEqual({ status: 404, body: { error: "This link no longer works" } });

  await fetch(`${s.url}/api/portals/${portalId}/links/${linkId}`, { method: "DELETE" });
  expect(await get(token)).toEqual(wrong);
  expect(await post(token, "cancel")).toEqual(wrong);

  const other = await open();
  await fetch(`${s.url}/api/portals/${other.portalId}`, { method: "DELETE" });
  expect(await get(other.token)).toEqual(wrong);
});

test("switching plan tells the gateway and answers with the subscription as it now is", async () => {
  const { token } = await open();
  const before = s.calls.length;
  const { status, body } = await post(token, "plan", { planId: "silver" });
  expect(status).toBe(200);
  expect(s.calls[before]).toEqual({ recurring: "update_subscription", subscription_id: "777", plan_id: "silver" });
  expect(body.subscription.plan.id).toBe("silver");
});

test("a plan the portal does not list is refused, and so is one the account no longer has", async () => {
  const { token } = await open({ plans: ["gold", "silver", "gone"] });
  const before = s.calls.length;
  expect((await post(token, "plan", { planId: "staff" })).status).toBe(422);
  expect((await post(token, "plan", { planId: "gone" })).status).toBe(422);
  expect((await post(token, "plan", {})).status).toBe(422);
  expect(s.calls.length).toBe(before);
});

test("each action is refused on the server when its switch is off", async () => {
  const { token } = await open({ actions: { switchPlan: false, changeCard: false, cancel: false, history: false } });
  const before = s.calls.length;
  const refusal = { status: 403, body: { error: "This isn't available for this subscription." } };
  expect(await post(token, "plan", { planId: "silver" })).toEqual(refusal);
  expect(await post(token, "card", { number: "4111111111111111", expMonth: "10", expYear: "29" })).toEqual(refusal);
  expect(await post(token, "cancel")).toEqual(refusal);
  expect(s.calls.length).toBe(before);
  const { body } = await get(token);
  expect(body.plans).toEqual([]);
  expect(body.history).toEqual([]);
});

test("a new card goes to the gateway and nowhere else", async () => {
  const { token, portalId } = await open();
  const logged: string[] = [];
  const spies = (["log", "error", "warn", "info"] as const).map((m) => spyOn(console, m).mockImplementation((...a: unknown[]) => { logged.push(a.join(" ")); }));
  const before = s.calls.length;
  const { status, body } = await post(token, "card", { number: "5431 1111 1111 1111", expMonth: "11", expYear: "30" });
  spies.forEach((spy) => spy.mockRestore());
  expect(status).toBe(200);
  expect(s.calls[before]).toEqual({ recurring: "update_subscription", subscription_id: "777", ccnumber: "5431111111111111", ccexp: "1130" });
  // Not echoed back, not logged, not stored.
  expect(body.subscription.card).toEqual({ brand: "mastercard", last4: "1111", exp: "1130" });
  expect(JSON.stringify(body)).not.toContain("5431111111111111");
  expect(logged.join("\n")).not.toContain("5431111111111111");
  const dump = JSON.stringify(s.db.listLinks(portalId)) + JSON.stringify(s.db.listPortals("local"));
  expect(dump).not.toContain("5431111111111111");
});

test("a card that fails its check never reaches the gateway, and a refusal from the gateway is passed on", async () => {
  const { token } = await open();
  const before = s.calls.length;
  const bad = await post(token, "card", { number: "4111111111111112", expMonth: "10", expYear: "29" });
  expect(bad).toEqual({ status: 422, body: { errors: [{ field: "number", message: "Enter a valid card number" }] } });
  expect(s.calls.length).toBe(before);

  s.stop();
  const gateway = stubGateway([{ status: "declined", code: "300", text: "Invalid Credit Card Number REFID:1" }]);
  gateway.subscriptions = [structuredClone(SUB)];
  s = startTestServer({ gateway });
  const made = await (await fetch(`${s.url}/api/portals`, json("POST", { name: "Members" }))).json() as any;
  const link = await (await fetch(`${s.url}/api/portals/${made.id}/links`, json("POST", { subscriptionId: "777" }))).json() as any;
  const answer = await post(link.url.split("/m/")[1], "card", { number: "4111111111111111", expMonth: "10", expYear: "29" });
  expect(answer).toEqual({ status: 422, body: { errors: [{ field: "number", message: "This card could not be saved. Check the details and try again." }] } });
});

test("cancelling deletes the subscription and the page then says when the plan runs to", async () => {
  const { token } = await open();
  const before = s.calls.length;
  const { status, body } = await post(token, "cancel");
  expect(s.calls[before]).toEqual({ recurring: "delete_subscription", subscription_id: "777" });
  expect(status).toBe(200);
  expect(body).toMatchObject({ state: "ended", ended: { planName: "Gold", amount: 2900, every: { unit: "month", count: 1 }, paidThrough: "2026-11-07" } });

  expect(s.gateway.subscriptions).toEqual([]);
  expect((await get(token)).body).toMatchObject({ state: "ended", ended: { paidThrough: "2026-11-07" } });
  // Nothing more can be done to it.
  expect((await post(token, "plan", { planId: "silver" })).status).toBe(409);
});

test("a subscription that ended somewhere else shows as ended, and actions on it are refused", async () => {
  const { token } = await open();
  s.gateway.subscriptions = [];
  expect((await get(token)).body).toMatchObject({ state: "ended", ended: null });
  const before = s.calls.length;
  expect(await post(token, "cancel")).toEqual({ status: 409, body: { error: "This subscription has ended." } });
  expect(s.calls.length).toBe(before);
});

test("the page still loads when only the payments cannot be read, and not at all when the gateway is down", async () => {
  const { token } = await open();
  s.gateway.chargesDown = true;
  const partial = await get(token);
  expect(partial.status).toBe(200);
  expect(partial.body.history).toBeNull();

  s.gateway.subscriptionsDown = true;
  expect(await get(token)).toEqual({ status: 502, body: { error: "We can't reach the payment system right now. Try again in a moment." } });
});

test("a subscriber is slowed down after too many requests", async () => {
  const { token } = await open();
  let last = 200;
  for (let i = 0; i < 31; i++) last = (await fetch(`${s.url}/api/manage/${token}`)).status;
  expect(last).toBe(429);
});

test("a change the gateway made is reported as made, even when it cannot be read back", async () => {
  const { token } = await open();
  const transact = s.gateway.transact;
  // The gateway takes the change, then stops answering.
  s.gateway.transact = async (key, params) => { const r = await transact(key, params); s.gateway.subscriptionsDown = true; return r; };
  const plan = await post(token, "plan", { planId: "silver" });
  expect(plan.status).toBe(200);
  expect(plan.body.subscription.plan).toEqual(SILVER);

  s.gateway.subscriptionsDown = false;
  const card = await post(token, "card", { number: "5431111111111111", expMonth: "11", expYear: "30" });
  expect(card.status).toBe(200);
  expect(card.body.subscription.card).toEqual({ brand: "mastercard", last4: "1111", exp: "1130" });
  expect(JSON.stringify(card.body)).not.toContain("5431111111111111");
});
