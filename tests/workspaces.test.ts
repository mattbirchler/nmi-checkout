import { test, expect, afterEach } from "bun:test";
import { Database } from "bun:sqlite";
import { asShown, startTestServer, json, STUB_KEYS, stubGateway } from "./helpers";
import { createDb } from "../src/server/db";
import { createSecretBox } from "../src/server/secretBox";
import { createWorkspaces } from "../src/server/workspaces";
import { HOSTED_CHECKOUT_LIMIT, HOSTED_WORKSPACE_LIMIT, KEY_SAVES_PER_MINUTE, WORKSPACE_COOKIE } from "../src/server/app";
import { KEYS_REQUIRED } from "../src/shared/access";

/*
  A hosted server: every browser has its own workspace, found by its cookie, holding the keys it saved and the
  checkouts it made. The environment's keys (STUB_KEYS here) must never be used for anyone.
*/

let s: ReturnType<typeof startTestServer>;
afterEach(() => { s?.stop(); });

const ORIGIN = "https://checkout.example";
const A = { securityKey: "sec-key-of-a-1111", tokenizationKey: "tok-key-of-a", v4Key: "v4-key-of-a-2222" };
const B = { securityKey: "sec-key-of-b-3333", tokenizationKey: "tok-key-of-b" };
const fixed = { name: "Invoice", charge: { type: "fixed", amount: 2500 } };
const hosted = (overrides: Parameters<typeof startTestServer>[0] = {}) => { s = startTestServer({ hosted: { origin: ORIGIN }, ...overrides }); };
const withCookie = (cookie: string, init: RequestInit = {}): RequestInit => ({ ...init, headers: { ...init.headers, cookie } });

/** Saves a mode's keys from a browser with no workspace, and answers with the cookie it was given. */
async function join(keys: object, mode = "test"): Promise<string> {
  const res = await fetch(`${s.url}/api/account/keys/${mode}`, json("PUT", keys));
  expect(res.status).toBe(200);
  const set = res.headers.get("set-cookie")!;
  expect(set).toContain("HttpOnly");
  expect(set).toContain("SameSite=Lax");
  expect(set).toContain("Secure");
  return set.split(";")[0]!;
}

test("a browser with no workspace is told so, and sees no keys from the environment", async () => {
  hosted();
  const account = await (await fetch(`${s.url}/api/account`)).json();
  expect(account).toEqual({
    hosted: true, modes: { test: false, live: false }, env: { test: false, live: false }, keys: { test: null, live: null }, lanOrigin: null,
  });
  for (const path of ["/api/checkouts", "/api/templates", "/api/account/surcharge?mode=test"]) {
    const res = await fetch(`${s.url}${path}`);
    expect([path, res.status]).toEqual([path, 401]);
    expect(await res.json()).toEqual({ error: KEYS_REQUIRED });
  }
  expect((await fetch(`${s.url}/api/checkouts`, json("POST", fixed))).status).toBe(401);
  expect(s.db.listCheckouts()).toHaveLength(0);
});

test("saving keys makes a workspace with sample checkouts, and the answer never carries a secret key", async () => {
  hosted();
  const res = await fetch(`${s.url}/api/account/keys/test`, json("PUT", A));
  const text = await res.text();
  expect(text).not.toContain(A.securityKey);
  expect(text).not.toContain(A.v4Key);
  expect(JSON.parse(text)).toMatchObject({
    hosted: true, modes: { test: true, live: false },
    // A v4 key sent for the test account is not kept: only the live account surcharges.
    keys: { test: { securityKeyEnding: "1111", tokenizationKey: "tok-key-of-a", hasV4Key: false }, live: null },
  });
  const cookie = res.headers.get("set-cookie")!.split(";")[0]!;
  const list = await (await fetch(`${s.url}/api/checkouts`, withCookie(cookie))).json() as any;
  expect(list.checkouts).toHaveLength(4);
  expect(list.checkouts[0].url.startsWith(`${ORIGIN}/c/`)).toBe(true);
  // A later read of the account is as discreet.
  const again = await (await fetch(`${s.url}/api/account`, withCookie(cookie))).text();
  expect(again).not.toContain(A.securityKey);
  expect(again).not.toContain(A.v4Key);
});

test("the database holds neither the keys nor the cookie's token", async () => {
  const raw = new Database(":memory:");
  const db = createDb(raw);
  hosted({ db, workspaces: createWorkspaces(db, createSecretBox("the server's secret")) });
  const cookie = await join(A);
  const token = cookie.slice(WORKSPACE_COOKIE.length + 1);
  const dump = JSON.stringify(raw.query("SELECT * FROM workspaces").all());
  for (const secret of [A.securityKey, A.v4Key, A.tokenizationKey, token]) expect(dump).not.toContain(secret);
  // Another secret cannot read them back: the mode simply has no keys.
  const other = createWorkspaces(db, createSecretBox("another secret"));
  const id = (raw.query("SELECT id FROM workspaces").get() as { id: string }).id;
  expect(other.keysFor(id, "test")).toBeNull();
});

test("each workspace sees only its own checkouts and keys", async () => {
  hosted();
  const a = await join(A), b = await join(B);
  const made = await (await fetch(`${s.url}/api/checkouts`, withCookie(a, json("POST", fixed)))).json() as any;
  expect((await fetch(`${s.url}/api/checkouts/${made.id}`, withCookie(a))).status).toBe(200);
  for (const init of [undefined, json("PATCH", { name: "Taken" }), { method: "DELETE" }])
    expect((await fetch(`${s.url}/api/checkouts/${made.id}`, withCookie(b, init))).status).toBe(404);
  expect((await fetch(`${s.url}/api/checkouts/${made.id}/saved-card`, withCookie(b))).status).toBe(404);
  expect(s.db.getCheckout(made.id)!.config.name).toBe("Invoice");
  const listB = await (await fetch(`${s.url}/api/checkouts`, withCookie(b))).json() as any;
  expect(listB.checkouts.map((c: any) => c.id)).not.toContain(made.id);
  const accountB = await (await fetch(`${s.url}/api/account`, withCookie(b))).json() as any;
  expect(accountB.keys.test).toEqual({ securityKeyEnding: "3333", tokenizationKey: "tok-key-of-b", hasV4Key: false });
});

test("a checkout is paid with its own workspace's keys, by a customer with no cookie", async () => {
  const gateway = stubGateway();
  const keysUsed: string[] = [];
  const transact = gateway.transact;
  gateway.transact = async (key, params) => { keysUsed.push(key); return transact(key, params); };
  hosted({ gateway });
  const a = await join(A), b = await join(B);
  const ofA = await (await fetch(`${s.url}/api/checkouts`, withCookie(a, json("POST", fixed)))).json() as any;
  const ofB = await (await fetch(`${s.url}/api/checkouts`, withCookie(b, json("POST", fixed)))).json() as any;
  for (const [id, tokenizationKey] of [[ofA.id, A.tokenizationKey], [ofB.id, B.tokenizationKey]]) {
    const pub = await (await fetch(`${s.url}/api/checkouts/${id}/public`)).json() as any;
    expect(pub.tokenizationKey).toBe(tokenizationKey);
    const body = asShown(s.db, id, { attemptId: crypto.randomUUID(), paymentToken: "tok_1", name: "Ada Lovelace", email: "ada@example.com" });
    expect((await fetch(`${s.url}/api/checkouts/${id}/pay`, json("POST", body))).status).toBe(200);
  }
  expect(keysUsed).toEqual([A.securityKey, B.securityKey]);
  expect(keysUsed).not.toContain(STUB_KEYS.securityKey);
});

test("a mode without saved keys cannot take a payment, whatever the environment holds", async () => {
  hosted({ keysFor: () => STUB_KEYS });
  const a = await join(A, "test");
  const live = await (await fetch(`${s.url}/api/checkouts`, withCookie(a, json("POST", { ...fixed, mode: "live" })))).json() as any;
  const pub = await (await fetch(`${s.url}/api/checkouts/${live.id}/public`)).json() as any;
  expect(pub.tokenizationKey).toBeNull();
  const body = asShown(s.db, live.id, { attemptId: crypto.randomUUID(), paymentToken: "tok_1", name: "Ada Lovelace", email: "ada@example.com" });
  expect((await fetch(`${s.url}/api/checkouts/${live.id}/pay`, json("POST", body))).status).toBe(503);
  expect(s.calls).toHaveLength(0);
});

test("a security key the gateway does not know is refused and nothing is made", async () => {
  hosted();
  const res = await fetch(`${s.url}/api/account/keys/test`, json("PUT", { ...A, securityKey: "wrong-key" }));
  expect(res.status).toBe(422);
  expect((await res.json() as any).errors[0].field).toBe("securityKey");
  expect(res.headers.get("set-cookie")).toBeNull();
});

test("both required keys are asked for, and a gateway that cannot be reached is not a wrong key", async () => {
  const gateway = stubGateway();
  hosted({ gateway });
  const missing = await fetch(`${s.url}/api/account/keys/test`, json("PUT", { securityKey: "  " }));
  expect(missing.status).toBe(422);
  expect((await missing.json() as any).errors.map((e: any) => e.field)).toEqual(["securityKey", "tokenizationKey"]);
  const { GatewayUnreachable } = await import("../src/server/gateway");
  gateway.checkKey = async () => { throw new GatewayUnreachable("down"); };
  const down = await fetch(`${s.url}/api/account/keys/test`, json("PUT", A));
  expect(down.status).toBe(502);
  expect(down.headers.get("set-cookie")).toBeNull();
});

test("keys can be changed a field at a time, added for the other mode, and removed", async () => {
  const gateway = stubGateway();
  let checks = 0;
  gateway.checkKey = async () => { checks++; return true; };
  hosted({ gateway });
  const a = await join(A);
  expect(checks).toBe(1);
  // Only the tokenization key: the saved security key stays and is not checked again.
  let account = await (await fetch(`${s.url}/api/account/keys/test`, withCookie(a, json("PUT", { tokenizationKey: "tok-key-2" })))).json() as any;
  expect(account.keys.test).toEqual({ securityKeyEnding: "1111", tokenizationKey: "tok-key-2", hasV4Key: false });
  expect(checks).toBe(1);
  account = await (await fetch(`${s.url}/api/account/keys/live`, withCookie(a, json("PUT", { securityKey: "live-sec-7777", tokenizationKey: "live-tok" })))).json() as any;
  expect(account.modes).toEqual({ test: true, live: true });
  expect(account.keys.live).toEqual({ securityKeyEnding: "7777", tokenizationKey: "live-tok", hasV4Key: false });
  // The live account's v4 key is added on its own, and kept when another field changes.
  account = await (await fetch(`${s.url}/api/account/keys/live`, withCookie(a, json("PUT", { v4Key: "live-v4" })))).json() as any;
  expect(account.keys.live.hasV4Key).toBe(true);
  account = await (await fetch(`${s.url}/api/account/keys/live`, withCookie(a, json("PUT", { tokenizationKey: "live-tok-2" })))).json() as any;
  expect(account.keys.live).toEqual({ securityKeyEnding: "7777", tokenizationKey: "live-tok-2", hasV4Key: true });
  expect(checks).toBe(2);
  account = await (await fetch(`${s.url}/api/account/keys/test`, withCookie(a, { method: "DELETE" }))).json() as any;
  expect(account.modes).toEqual({ test: false, live: true });
  // The checkouts are still there.
  expect(((await (await fetch(`${s.url}/api/checkouts`, withCookie(a))).json()) as any).checkouts).toHaveLength(4);
});

test("removing the workspace forgets its keys and checkouts and clears the cookie", async () => {
  hosted();
  const a = await join(A);
  const res = await fetch(`${s.url}/api/account`, withCookie(a, { method: "DELETE" }));
  expect(res.status).toBe(200);
  expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
  expect((await fetch(`${s.url}/api/checkouts`, withCookie(a))).status).toBe(401);
  expect(s.db.listCheckouts()).toHaveLength(0);
});

test("a made-up cookie opens nothing", async () => {
  hosted();
  await join(A);
  expect((await fetch(`${s.url}/api/checkouts`, withCookie(`${WORKSPACE_COOKIE}=guess`))).status).toBe(401);
});

test("a change sent from another site's page is refused", async () => {
  hosted();
  const a = await join(A);
  const from = (origin: string) => fetch(`${s.url}/api/checkouts`, withCookie(a, { ...json("POST", fixed), headers: { "Content-Type": "application/json", origin } }));
  expect((await from("https://elsewhere.example")).status).toBe(403);
  expect((await from(ORIGIN)).status).toBe(201);
});

test("without a named proxy header, a caller cannot choose its own address", async () => {
  hosted();
  const save = (ip: string) => fetch(`${s.url}/api/account/keys/test`, { ...json("PUT", { securityKey: "wrong" }), headers: { "Content-Type": "application/json", "x-real-ip": ip } });
  for (let i = 0; i < KEY_SAVES_PER_MINUTE; i++) expect((await save(`203.0.113.${i}`)).status).toBe(422);
  expect((await save("203.0.113.200")).status).toBe(429);
});

test("a proxy header that is not an address is not believed", async () => {
  s = startTestServer({ hosted: { origin: ORIGIN, clientIpHeader: "x-real-ip" } });
  const save = (ip: string) => fetch(`${s.url}/api/account/keys/test`, { ...json("PUT", { securityKey: "wrong" }), headers: { "Content-Type": "application/json", "x-real-ip": ip } });
  for (let i = 0; i < KEY_SAVES_PER_MINUTE; i++) expect((await save(`not an address ${i}`)).status).toBe(422);
  expect((await save("still not one")).status).toBe(429);
});

test("a server that is full makes no more workspaces, and lets the ones it has carry on", async () => {
  hosted();
  const a = await join(A);
  for (let i = 1; i < HOSTED_WORKSPACE_LIMIT; i++) s.db.insertWorkspace(`ws_fill_${i}`, `hash_${i}`);
  const full = await fetch(`${s.url}/api/account/keys/test`, json("PUT", B));
  expect(full.status).toBe(503);
  expect(full.headers.get("set-cookie")).toBeNull();
  expect((await fetch(`${s.url}/api/account/keys/live`, withCookie(a, json("PUT", B)))).status).toBe(200);
});

test("key saves are limited by the caller's address, as the proxy reports it", async () => {
  s = startTestServer({ hosted: { origin: ORIGIN, clientIpHeader: "x-real-ip" } });
  const save = (ip: string) => fetch(`${s.url}/api/account/keys/test`, { ...json("PUT", { securityKey: "wrong" }), headers: { "Content-Type": "application/json", "x-real-ip": ip } });
  for (let i = 0; i < KEY_SAVES_PER_MINUTE; i++) expect((await save("203.0.113.5")).status).toBe(422);
  expect((await save("203.0.113.5")).status).toBe(429);
  expect((await save("203.0.113.6")).status).toBe(422);
});

test("a hosted workspace holds a limited number of checkouts", async () => {
  hosted();
  const a = await join(A);
  const first = await (await fetch(`${s.url}/api/checkouts`, withCookie(a, json("POST", fixed)))).json() as any;
  const row = s.db.getCheckout(first.id)!;
  for (let i = 5; i < HOSTED_CHECKOUT_LIMIT; i++) s.db.insertCheckout(`co_fill_${i}`, row.config, row.workspaceId);
  const over = await fetch(`${s.url}/api/checkouts`, withCookie(a, json("POST", fixed)));
  expect(over.status).toBe(409);
  expect(s.db.countCheckouts(row.workspaceId)).toBe(HOSTED_CHECKOUT_LIMIT);
  // Another workspace is not held back by this one.
  const b = await join(B);
  expect((await fetch(`${s.url}/api/checkouts`, withCookie(b, json("POST", fixed)))).status).toBe(201);
});

test("on a local server keys saved in the builder take the place of the environment's", async () => {
  s = startTestServer();
  let account = await (await fetch(`${s.url}/api/account`)).json() as any;
  expect(account.env).toEqual({ test: true, live: false });
  const res = await fetch(`${s.url}/api/account/keys/test`, json("PUT", B));
  expect(res.headers.get("set-cookie")).toBeNull();
  account = await res.json();
  expect(account.env.test).toBe(false);
  expect(account.keys.test.securityKeyEnding).toBe("3333");
  const made = await (await fetch(`${s.url}/api/checkouts`, json("POST", fixed))).json() as any;
  const pub = await (await fetch(`${s.url}/api/checkouts/${made.id}/public`)).json() as any;
  expect(pub.tokenizationKey).toBe("tok-key-of-b");
  // Removed, the environment's are used again.
  account = await (await fetch(`${s.url}/api/account/keys/test`, { method: "DELETE" })).json();
  expect(account).toMatchObject({ modes: { test: true }, env: { test: true }, keys: { test: null } });
});
