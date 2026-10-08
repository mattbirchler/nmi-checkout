import { test, expect, afterEach } from "bun:test";
import { startTestServer, json, STUB_KEYS } from "./helpers";
import { LINKS_PER_MINUTE } from "../src/server/app";
import type { Subscription } from "../src/shared/portal";

let s: ReturnType<typeof startTestServer>;
afterEach(() => s?.stop());

export const SUB: Subscription = {
  id: "777", plan: { id: "gold", name: "Gold", amount: 2900, every: { unit: "month", count: 1 }, payments: null },
  nextChargeDate: "2026-11-07", completedPayments: 1, card: { brand: "visa", last4: "1111", exp: "1029" }, email: "ada@example.com",
};
const make = async (body: unknown = { name: "Members" }) => {
  const res = await fetch(`${s.url}/api/portals`, json("POST", body));
  return { res, data: await res.json() as any };
};

test("a portal is created with defaults, listed, changed and deleted", async () => {
  s = startTestServer();
  const { res, data } = await make();
  expect(res.status).toBe(201);
  expect(data.id).toMatch(/^po_/);
  expect(data.config.actions.cancel).toBe(true);

  const list = await (await fetch(`${s.url}/api/portals`)).json() as any;
  expect(list.portals.map((p: any) => p.id)).toEqual([data.id]);

  const patched = await fetch(`${s.url}/api/portals/${data.id}`, json("PATCH", { actions: { cancel: false } }));
  expect((await patched.json() as any).config.actions).toMatchObject({ cancel: false, switchPlan: true });

  const bad = await fetch(`${s.url}/api/portals/${data.id}`, json("PATCH", { name: "" }));
  expect(bad.status).toBe(422);

  expect((await fetch(`${s.url}/api/portals/${data.id}`, { method: "DELETE" })).status).toBe(204);
  expect((await fetch(`${s.url}/api/portals/${data.id}`)).status).toBe(404);
});

test("a link is made for a subscription the gateway has, and its token is shown once", async () => {
  s = startTestServer();
  s.gateway.subscriptions = [SUB];
  const { data } = await make();
  const res = await fetch(`${s.url}/api/portals/${data.id}/links`, json("POST", { subscriptionId: "777" }));
  expect(res.status).toBe(201);
  const link = await res.json() as any;
  expect(link.url).toMatch(new RegExp(`^${s.url}/m/[A-Za-z0-9_-]{43}$`));
  expect(link.expiresAt).toBeNull();

  const listed = await (await fetch(`${s.url}/api/portals/${data.id}/links`)).json() as any;
  expect(listed.links).toEqual([{ id: link.id, subscriptionId: "777", createdAt: expect.any(String), expiresAt: null, revokedAt: null, ended: false }]);
  expect(JSON.stringify(listed)).not.toContain(link.url.split("/m/")[1]);
});

test("a link is refused for a subscription the gateway does not have, and when the gateway cannot be asked", async () => {
  s = startTestServer();
  const { data } = await make();
  const unknown = await fetch(`${s.url}/api/portals/${data.id}/links`, json("POST", { subscriptionId: "404" }));
  expect(unknown.status).toBe(422);
  expect((await unknown.json() as any).errors[0]).toEqual({ field: "subscriptionId", message: "The gateway has no subscription with this ID in this account." });

  s.gateway.subscriptionsDown = true;
  expect((await fetch(`${s.url}/api/portals/${data.id}/links`, json("POST", { subscriptionId: "777" }))).status).toBe(502);

  const shape = await fetch(`${s.url}/api/portals/${data.id}/links`, json("POST", { subscriptionId: "777", expiresIn: 5 }));
  expect(shape.status).toBe(422);
});

test("a link can be given an expiry and can be revoked", async () => {
  s = startTestServer();
  s.gateway.subscriptions = [SUB];
  const { data } = await make();
  const link = await (await fetch(`${s.url}/api/portals/${data.id}/links`, json("POST", { subscriptionId: "777", expiresIn: 3600 }))).json() as any;
  expect(Date.parse(link.expiresAt) - Date.now()).toBeGreaterThan(3_500_000);
  expect((await fetch(`${s.url}/api/portals/${data.id}/links/${link.id}`, { method: "DELETE" })).status).toBe(204);
  expect((await fetch(`${s.url}/api/portals/${data.id}/links/${link.id}`, { method: "DELETE" })).status).toBe(404);
});

test("the builder can list the account's plans and subscriptions", async () => {
  s = startTestServer();
  s.gateway.subscriptions = [SUB];
  s.gateway.plans = [SUB.plan];
  expect(await (await fetch(`${s.url}/api/plans?mode=test`)).json()).toEqual({ available: true, plans: [SUB.plan] });
  expect(await (await fetch(`${s.url}/api/subscriptions?mode=test`)).json()).toEqual({ available: true, subscriptions: [SUB] });
  // No keys for live in the test server.
  expect(await (await fetch(`${s.url}/api/plans?mode=live`)).json()).toEqual({ available: false, plans: [] });
  s.gateway.subscriptionsDown = true;
  expect(await (await fetch(`${s.url}/api/subscriptions?mode=test`)).json()).toEqual({ available: false, subscriptions: [] });
  expect((await fetch(`${s.url}/api/plans`)).status).toBe(400);
});

const ORIGIN = "https://checkout.example";
/** A first visit to a hosted server that lends its test account, and the cookie it was given. */
async function visitHosted(): Promise<RequestInit> {
  s = startTestServer({ hosted: { origin: ORIGIN }, keysFor: (mode) => mode === "test" ? STUB_KEYS : null });
  const cookie = (await fetch(`${s.url}/api/account`)).headers.get("set-cookie")!.split(";")[0]!;
  return { headers: { cookie } };
}
const as = (who: RequestInit, init: RequestInit): RequestInit => ({ ...init, headers: { ...init.headers, ...who.headers, origin: ORIGIN } });

test("a visitor on the hosted server's lent account cannot see or take over its other subscriptions", async () => {
  const me = await visitHosted();
  s.gateway.subscriptions = [SUB];
  expect(await (await fetch(`${s.url}/api/subscriptions?mode=test`, me)).json()).toEqual({ available: false, shared: true, subscriptions: [] });
  const portal = await (await fetch(`${s.url}/api/portals`, as(me, json("POST", { name: "Members" })))).json() as any;
  const res = await fetch(`${s.url}/api/portals/${portal.id}/links`, as(me, json("POST", { subscriptionId: SUB.id })));
  expect(res.status).toBe(422);
  expect(s.db.listLinks(portal.id)).toHaveLength(0);
});

test("on the lent account a visitor can still link a subscription their own checkout started", async () => {
  const me = await visitHosted();
  s.gateway.subscriptions = [SUB];
  const portal = await (await fetch(`${s.url}/api/portals`, as(me, json("POST", { name: "Members" })))).json() as any;
  const mine = (await (await fetch(`${s.url}/api/checkouts`, me)).json() as any).checkouts[0].id;
  s.db.insertPayment({ id: "pay_mine", checkoutId: mine, attemptId: "a1", amount: 2900, cardBrand: null, cardLast4: null, totals: null, snapshot: null });
  s.db.updatePayment("pay_mine", { status: "paid", subscriptionId: SUB.id });
  const res = await fetch(`${s.url}/api/portals/${portal.id}/links`, as(me, json("POST", { subscriptionId: SUB.id })));
  expect(res.status).toBe(201);
});

test("making links is limited per workspace", async () => {
  s = startTestServer();
  s.gateway.subscriptions = [SUB];
  const { data } = await make();
  const post = () => fetch(`${s.url}/api/portals/${data.id}/links`, json("POST", { subscriptionId: SUB.id }));
  for (let i = 0; i < LINKS_PER_MINUTE; i++) expect((await post()).status).toBe(201);
  expect((await post()).status).toBe(429);
});
