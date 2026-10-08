import { test, expect, afterEach } from "bun:test";
import { startTestServer, json } from "./helpers";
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
