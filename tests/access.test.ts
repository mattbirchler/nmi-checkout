import { test, expect, afterEach, beforeEach } from "bun:test";
import { asShown, startTestServer, json, STUB_KEYS } from "./helpers";
import { BUILDER_LOCAL_ONLY } from "../src/shared/access";

/*
  The server listens on every interface so a phone can open a checkout link, but the builder's routes answer only
  the machine the server runs on. `from` is the address the next request appears to come from.
*/

let s: ReturnType<typeof startTestServer>;
let from: string | null;
const realLog = console.log;
beforeEach(() => { console.log = () => {}; from = "127.0.0.1"; });
afterEach(() => { console.log = realLog; s?.stop(); });

const LAN = "192.168.1.20";
const fixed = { name: "Invoice", charge: { type: "fixed", amount: 2500 } };
const ADDRESS = { address1: "1 Market St", city: "San Francisco", state: "CA", zip: "94105" };
const start = (overrides: Parameters<typeof startTestServer>[0] = {}) => {
  s = startTestServer({ clientAddress: () => from, ...overrides });
};
async function create(config: object = fixed): Promise<string> {
  const res = await fetch(`${s.url}/api/checkouts`, json("POST", config));
  expect(res.status).toBe(201);
  return (await res.json() as any).id;
}
const payBody = (id: string) => asShown(s.db, id, { attemptId: crypto.randomUUID(), paymentToken: "tok_1", name: "Ada Lovelace", email: "ada@example.com" });

/** Every merchant route, as a request against checkout `id`. */
const merchantRequests = (id: string): [string, string, RequestInit?][] => [
  ["list", "/api/checkouts"],
  ["create", "/api/checkouts", json("POST", fixed)],
  ["read", `/api/checkouts/${id}`],
  ["patch", `/api/checkouts/${id}`, json("PATCH", { name: "Renamed" })],
  ["saved card", `/api/checkouts/${id}/saved-card`],
  ["templates", "/api/templates"],
  ["account", "/api/account"],
  ["account surcharge", "/api/account/surcharge?mode=test"],
  ["portals", "/api/portals"],
  ["create portal", "/api/portals", json("POST", { name: "Members" })],
  ["plans", "/api/plans?mode=test"],
  ["subscriptions", "/api/subscriptions?mode=test"],
  // Last, so the routes above still have a checkout to answer for.
  ["delete", `/api/checkouts/${id}`, { method: "DELETE" }],
];

test("the sentence a caller on the network is given", () => {
  expect(BUILDER_LOCAL_ONLY).toBe("The builder is only available on the computer running it.");
});

test("every merchant route refuses a caller that is not on this machine, and changes nothing", async () => {
  start();
  const id = await create({ ...fixed, customer: { vaultId: "vault_ok" } });
  from = LAN;
  for (const [name, path, init] of merchantRequests(id)) {
    const res = await fetch(`${s.url}${path}`, init);
    const text = await res.text();
    expect([name, res.status]).toEqual([name, 403]);
    expect(JSON.parse(text)).toEqual({ error: BUILDER_LOCAL_ONLY });
    for (const secret of ["vault_ok", STUB_KEYS.securityKey, STUB_KEYS.tokenizationKey]) expect(text).not.toContain(secret);
  }
  // Nothing was created, renamed or deleted.
  const rows = s.db.listCheckouts();
  expect(rows).toHaveLength(1);
  expect(rows[0]!.config.name).toBe("Invoice");
});

test("every merchant route answers this machine, by IPv4, IPv6 and the mapped form", async () => {
  for (const address of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
    start();
    from = address;
    const id = await create();
    for (const [name, path, init] of merchantRequests(id)) {
      const res = await fetch(`${s.url}${path}`, init);
      expect([address, name, res.status < 300]).toEqual([address, name, true]);
    }
    s.stop();
  }
});

test("an address that cannot be read is treated as the network", async () => {
  start();
  const id = await create();
  from = null;
  expect((await fetch(`${s.url}/api/checkouts`)).status).toBe(403);
  expect((await fetch(`${s.url}/api/checkouts/${id}`)).status).toBe(403);
});

test("a forwarded header does not make a network caller local, nor a local caller remote", async () => {
  start();
  const id = await create();
  from = LAN;
  const spoofed = await fetch(`${s.url}/api/checkouts`, { headers: { "x-forwarded-for": "127.0.0.1" } });
  expect(spoofed.status).toBe(403);
  from = "127.0.0.1";
  const local = await fetch(`${s.url}/api/checkouts/${id}`, { headers: { "x-forwarded-for": LAN } });
  expect(local.status).toBe(200);
});

test("a page that reaches this machine under another site's name is refused the builder", async () => {
  start();
  const id = await create();
  // A loopback connection, but the browser asked for evil.example: the name was pointed at 127.0.0.1.
  const as = (init: RequestInit = {}) => ({ ...init, headers: { ...init.headers, host: "evil.example:3000", origin: "http://evil.example:3000" } });
  expect((await fetch(`${s.url}/api/checkouts`, as())).status).toBe(403);
  const keys = await fetch(`${s.url}/api/account/keys/test`, as(json("PUT", { securityKey: "theirs", tokenizationKey: "theirs" })));
  expect(keys.status).toBe(403);
  expect((await fetch(`${s.url}/api/checkouts/${id}`, as({ method: "DELETE" }))).status).toBe(403);
  expect(s.db.getCheckout(id)).not.toBeNull();
  // The customer's side still answers under any name.
  expect((await fetch(`${s.url}/api/checkouts/${id}/public`, as())).status).toBe(200);
});

test("the customer routes answer a caller on the network", async () => {
  start();
  const id = await create({ ...fixed, fields: { billingAddress: "required" } });
  from = LAN;
  const pub = await fetch(`${s.url}/api/checkouts/${id}/public`);
  expect(pub.status).toBe(200);
  expect((await pub.json() as any).charge.amount).toBe(2500);

  const quote = await fetch(`${s.url}/api/checkouts/${id}/surcharge-quote`, json("POST", { card: "new", bin: "454634", billing: ADDRESS }));
  expect(quote.status).toBe(200);

  const paid = await fetch(`${s.url}/api/checkouts/${id}/pay`, json("POST", { ...payBody(id), billing: ADDRESS }));
  expect(paid.status).toBe(200);
  const { paymentId } = await paid.json() as any;

  const receipt = await fetch(`${s.url}/api/payments/${paymentId}/receipt`);
  expect(receipt.status).toBe(200);
  expect((await fetch(`${s.url}/api/health`)).status).toBe(200);
});

test("with the opt-out set, the merchant routes answer the network as before", async () => {
  start({ allowRemoteBuilder: true });
  from = LAN;
  const id = await create();
  for (const [name, path, init] of merchantRequests(id)) {
    const res = await fetch(`${s.url}${path}`, init);
    expect([name, res.status < 300]).toEqual([name, true]);
  }
});

test("left to itself, the server reads the caller's address from the connection", async () => {
  // No `clientAddress` here: the test's own requests arrive over loopback and are let in.
  s = startTestServer();
  expect((await fetch(`${s.url}/api/checkouts`)).status).toBe(200);
});
