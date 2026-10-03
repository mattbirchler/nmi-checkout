import { test, expect, afterEach, spyOn } from "bun:test";
import { startTestServer, json, stubGateway, stubSurcharge, STUB_KEYS, STUB_LIVE_KEYS } from "./helpers";
import { parseConfig } from "../src/shared/config";

let s: ReturnType<typeof startTestServer>;
afterEach(() => s?.stop());

const fixed = { name: "Invoice", charge: { type: "fixed", amount: 2500 } };
const create = async (body: unknown = fixed) => {
  const res = await fetch(`${s.url}/api/checkouts`, json("POST", body));
  return { res, data: await res.json() as any };
};

test("create returns id, link and the config with defaults", async () => {
  s = startTestServer();
  const { res, data } = await create();
  expect(res.status).toBe(201);
  expect(data.url).toBe(`${s.url}/c/${data.id}`);
  expect(data.config.branding.layout).toBe("split");
});

test("create rejects invalid config with field errors and bad JSON with 400", async () => {
  s = startTestServer();
  const { res, data } = await create({ name: "x", charge: { type: "fixed", amount: -1 } });
  expect(res.status).toBe(422);
  expect(data.errors[0].field).toBe("charge.amount");
  const bad = await fetch(`${s.url}/api/checkouts`, { method: "POST", body: "{nope" });
  expect(bad.status).toBe(400);
});

test("get, list and 404", async () => {
  s = startTestServer();
  const { data } = await create();
  expect((await (await fetch(`${s.url}/api/checkouts/${data.id}`)).json() as any).config.name).toBe("Invoice");
  expect((await (await fetch(`${s.url}/api/checkouts`)).json() as any).checkouts).toHaveLength(1);
  expect((await fetch(`${s.url}/api/checkouts/co_missing`)).status).toBe(404);
});

test("patch merges objects, replaces arrays and re-validates", async () => {
  s = startTestServer();
  const { data } = await create({ ...fixed, content: { headline: "Pay", blocks: [{ id: "a", text: "One" }] } });
  const ok = await fetch(`${s.url}/api/checkouts/${data.id}`, json("PATCH", {
    branding: { color: "#FF0000" }, content: { blocks: [] },
  }));
  const merged = (await ok.json() as any).config;
  expect(merged.branding.color).toBe("#FF0000");
  expect(merged.branding.layout).toBe("split");
  expect(merged.content.headline).toBe("Pay");
  expect(merged.content.blocks).toEqual([]);
  const bad = await fetch(`${s.url}/api/checkouts/${data.id}`, json("PATCH", { branding: { color: "red" } }));
  expect(bad.status).toBe(422);
});

test("public view has the tokenization key and no secrets, vault id or internal name", async () => {
  s = startTestServer();
  const { data } = await create({ ...fixed, name: "Ledger name 42", customer: { vaultId: "vault_ok", offerSave: true } });
  const res = await fetch(`${s.url}/api/checkouts/${data.id}/public`);
  const text = await res.text();
  const pub = JSON.parse(text);
  expect(Object.keys(pub).sort()).toEqual(
    ["branding", "charge", "content", "fields", "id", "mode", "offerSave", "savedCard", "surcharge", "tokenizationKey"]);
  expect(pub.surcharge).toBeNull();
  expect(pub.tokenizationKey).toBe("pk_test");
  expect(pub.savedCard).toEqual({ brand: "visa", last4: "1111", exp: "1029" });
  expect(pub.offerSave).toBe(true);
  for (const secret of [STUB_KEYS.securityKey, STUB_KEYS.v4Key, "vault_ok", "Ledger name 42"]) {
    expect(text).not.toContain(secret);
  }
});

test("public view falls back to new card entry when the vault customer is gone", async () => {
  s = startTestServer();
  const { data } = await create({ ...fixed, customer: { vaultId: "vault_deleted" } });
  const pub = await (await fetch(`${s.url}/api/checkouts/${data.id}/public`)).json() as any;
  expect(pub.savedCard).toBeNull();
});

test("public view reports missing keys with a null tokenization key", async () => {
  s = startTestServer();
  const { data } = await create({ ...fixed, mode: "live" });
  const pub = await (await fetch(`${s.url}/api/checkouts/${data.id}/public`)).json() as any;
  expect(pub.tokenizationKey).toBeNull();
});

test("delete removes a checkout, then reports 404", async () => {
  s = startTestServer();
  const { data } = await create();
  const del = await fetch(`${s.url}/api/checkouts/${data.id}`, { method: "DELETE" });
  expect(del.status).toBe(204);
  expect(await del.text()).toBe("");
  expect((await fetch(`${s.url}/api/checkouts/${data.id}`)).status).toBe(404);
  const list = await (await fetch(`${s.url}/api/checkouts`)).json() as any;
  expect(list.checkouts).toEqual([]);
  expect((await fetch(`${s.url}/api/checkouts/${data.id}`, { method: "DELETE" })).status).toBe(404);
});

test("account reports which modes have keys and never the keys", async () => {
  s = startTestServer();
  const res = await fetch(`${s.url}/api/account`);
  const text = await res.text();
  expect(res.status).toBe(200);
  expect(JSON.parse(text)).toEqual({ modes: { test: true, live: false } });
  for (const key of Object.values(STUB_KEYS)) expect(text).not.toContain(key);
});

test("templates come back fully parsed and in test mode", async () => {
  s = startTestServer();
  const { templates } = await (await fetch(`${s.url}/api/templates`)).json() as any;
  expect(templates.map((t: any) => t.key)).toEqual(["invoice", "order", "donation", "membership"]);
  for (const t of templates) {
    expect(Object.keys(t).sort()).toEqual(["config", "description", "key", "label"]);
    const parsed = parseConfig(t.config);
    expect(parsed).toMatchObject({ ok: true });
    if (parsed.ok) expect(parsed.config).toEqual(t.config);
    expect(t.config.mode).toBe("test");
  }
});

const savedCard = async (id: string) => {
  const res = await fetch(`${s.url}/api/checkouts/${id}/saved-card`);
  return { res, text: await res.text() };
};

test("saved card route returns the card for the checkout's vault id, and never the id or the BIN", async () => {
  s = startTestServer();
  const { data } = await create({ ...fixed, customer: { vaultId: "vault_ok" } });
  const { res, text } = await savedCard(data.id);
  expect(res.status).toBe(200);
  expect(JSON.parse(text)).toEqual({ savedCard: { brand: "visa", last4: "1111", exp: "1029" } });
  for (const secret of ["vault_ok", "411111", STUB_KEYS.securityKey, STUB_KEYS.v4Key]) expect(text).not.toContain(secret);
});

test("saved card route returns null for an unknown vault id, no vault id, or a mode without keys", async () => {
  s = startTestServer();
  const unknown = await create({ ...fixed, customer: { vaultId: "vault_made_up" } });
  const none = await create();
  const noKeys = await create({ ...fixed, mode: "live", customer: { vaultId: "vault_ok" } });
  for (const { data } of [unknown, none, noKeys]) {
    const { res, text } = await savedCard(data.id);
    expect(res.status).toBe(200);
    expect(JSON.parse(text)).toEqual({ savedCard: null });
    expect(text).not.toContain("vault_");
  }
});

test("saved card route is 404 for an unknown checkout", async () => {
  s = startTestServer();
  expect((await savedCard("co_missing")).res.status).toBe(404);
});

test("saved card route turns a gateway failure into null and logs it without the key or the vault id", async () => {
  const gateway = stubGateway();
  gateway.getVaultCustomer = async (key: string) => { throw new Error(`gateway down for ${key}`); };
  s = startTestServer({ gateway });
  const { data } = await create({ ...fixed, customer: { vaultId: "vault_ok" } });
  const logged: string[] = [];
  const error = spyOn(console, "error").mockImplementation((...args: unknown[]) => { logged.push(args.join(" ")); });
  try {
    const { res, text } = await savedCard(data.id);
    expect(res.status).toBe(200);
    expect(JSON.parse(text)).toEqual({ savedCard: null });
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain(data.id);
    for (const secret of [STUB_KEYS.securityKey, "vault_ok"]) expect(logged[0]).not.toContain(secret);
  } finally {
    error.mockRestore();
  }
});

// ---- surcharging ---------------------------------------------------------------------------------------------

const bothModes = (mode: "test" | "live") => (mode === "live" ? STUB_LIVE_KEYS : STUB_KEYS);
const ALL_KEYS = [...Object.values(STUB_KEYS), ...Object.values(STUB_LIVE_KEYS)];
const surchargeOn = { ...fixed, mode: "live", fields: { billingAddress: "required" }, surcharge: { enabled: true } };

const accountSurcharge = async (query: string) => {
  const res = await fetch(`${s.url}/api/account/surcharge${query}`);
  return { res, text: await res.text() };
};

test("account surcharge route reports each mode's setting, asking with that mode's v4 key and never returning a key", async () => {
  const surcharge = stubSurcharge({
    getAccount: async (key) => key === STUB_LIVE_KEYS.v4Key
      ? { enabled: true, percent: null, displayPercent: "3.00" }
      : { enabled: true, percent: 2.5, displayPercent: "2.50" },
  });
  s = startTestServer({ keysFor: bothModes, surcharge });
  const live = await accountSurcharge("?mode=live");
  expect(live.res.status).toBe(200);
  expect(JSON.parse(live.text)).toEqual({ available: true, enabled: true, displayPercent: "3.00" });
  const testMode = await accountSurcharge("?mode=test");
  expect(testMode.res.status).toBe(200);
  expect(JSON.parse(testMode.text)).toEqual({ available: true, enabled: true, displayPercent: "2.50" });
  expect(surcharge.accountCalls).toEqual([STUB_LIVE_KEYS.v4Key, STUB_KEYS.v4Key]);
  for (const key of ALL_KEYS) expect(live.text + testMode.text).not.toContain(key);
});

test("account surcharge route reports an account without surcharging as available and not enabled", async () => {
  s = startTestServer({ surcharge: stubSurcharge({ getAccount: async () => ({ enabled: false, percent: 3, displayPercent: "3.00" }) }) });
  expect(JSON.parse((await accountSurcharge("?mode=test")).text)).toEqual({ available: true, enabled: false, displayPercent: null });
});

test("account surcharge route is unavailable without keys for the mode, and does not ask the gateway", async () => {
  const surcharge = stubSurcharge();
  s = startTestServer({ surcharge });
  const { res, text } = await accountSurcharge("?mode=live");
  expect(res.status).toBe(200);
  expect(JSON.parse(text)).toEqual({ available: false, enabled: false, displayPercent: null });
  expect(surcharge.accountCalls).toEqual([]);
});

test("account surcharge route is unavailable when the lookup fails or throws", async () => {
  const failing = [
    stubSurcharge({ getAccount: async () => null }),
    stubSurcharge({ getAccount: async (key) => { throw new Error(`down for ${key}`); } }),
  ];
  for (const surcharge of failing) {
    s = startTestServer({ surcharge });
    const { res, text } = await accountSurcharge("?mode=test");
    expect(res.status).toBe(200);
    expect(JSON.parse(text)).toEqual({ available: false, enabled: false, displayPercent: null });
    for (const key of ALL_KEYS) expect(text).not.toContain(key);
    s.stop();
  }
});

test("account surcharge route refuses a missing or unknown mode", async () => {
  const surcharge = stubSurcharge();
  s = startTestServer({ keysFor: bothModes, surcharge });
  for (const query of ["", "?mode=", "?mode=prod", "?mode=LIVE", "?mode=test&mode=live"]) {
    const { res, text } = await accountSurcharge(query);
    expect(res.status).toBe(400);
    expect(JSON.parse(text)).toEqual({ error: "mode must be test or live" });
  }
  expect(surcharge.accountCalls).toEqual([]);
});

test("the account's surcharge setting is asked for once, then remembered", async () => {
  const surcharge = stubSurcharge();
  s = startTestServer({ keysFor: bothModes, surcharge });
  const { data } = await create(surchargeOn);
  await accountSurcharge("?mode=live");
  await fetch(`${s.url}/api/checkouts/${data.id}/public`);
  await fetch(`${s.url}/api/checkouts/${data.id}/public`);
  await accountSurcharge("?mode=live");
  expect(surcharge.accountCalls).toEqual([STUB_LIVE_KEYS.v4Key]);
});

const publicView = async (body: unknown) => {
  const { data } = await create(body);
  const res = await fetch(`${s.url}/api/checkouts/${data.id}/public`);
  return { res, text: await res.text() };
};

test("public view carries the surcharge rate on a live checkout with surcharging on, and no key", async () => {
  const surcharge = stubSurcharge();
  s = startTestServer({ keysFor: bothModes, surcharge });
  const { res, text } = await publicView(surchargeOn);
  expect(res.status).toBe(200);
  const pub = JSON.parse(text);
  expect(Object.keys(pub).sort()).toEqual(
    ["branding", "charge", "content", "fields", "id", "mode", "offerSave", "savedCard", "surcharge", "tokenizationKey"]);
  expect(pub.surcharge).toEqual({ displayPercent: "3.00" });
  expect(pub.tokenizationKey).toBe("pk_live");
  expect(surcharge.accountCalls).toEqual([STUB_LIVE_KEYS.v4Key]);
  for (const secret of [STUB_KEYS.securityKey, STUB_KEYS.v4Key, STUB_LIVE_KEYS.securityKey, STUB_LIVE_KEYS.v4Key]) {
    expect(text).not.toContain(secret);
  }
});

test("public view has no surcharge on a test checkout or with the setting off, and does not ask the gateway", async () => {
  const surcharge = stubSurcharge();
  s = startTestServer({ keysFor: bothModes, surcharge });
  for (const body of [fixed, { ...fixed, fields: { billingAddress: "required" } }, { ...surchargeOn, surcharge: { enabled: false } }]) {
    expect(JSON.parse((await publicView(body)).text).surcharge).toBeNull();
  }
  expect(surcharge.accountCalls).toEqual([]);
});

test("public view has no surcharge when the account does not have surcharging on", async () => {
  s = startTestServer({
    keysFor: bothModes,
    surcharge: stubSurcharge({ getAccount: async () => ({ enabled: false, percent: 3, displayPercent: "3.00" }) }),
  });
  expect(JSON.parse((await publicView(surchargeOn)).text).surcharge).toBeNull();
});

test("public view has no surcharge without live keys", async () => {
  const surcharge = stubSurcharge();
  s = startTestServer({ surcharge });
  const pub = JSON.parse((await publicView(surchargeOn)).text);
  expect(pub.surcharge).toBeNull();
  expect(pub.tokenizationKey).toBeNull();
  expect(surcharge.accountCalls).toEqual([]);
});

test("public view still loads, without a surcharge, when the account lookup fails or throws", async () => {
  const failing = [
    stubSurcharge({ getAccount: async () => null }),
    stubSurcharge({ getAccount: async (key) => { throw new Error(`down for ${key}`); } }),
  ];
  for (const surcharge of failing) {
    s = startTestServer({ keysFor: bothModes, surcharge });
    const { res, text } = await publicView(surchargeOn);
    expect(res.status).toBe(200);
    const pub = JSON.parse(text);
    expect(pub.surcharge).toBeNull();
    expect(pub.charge).toEqual({ type: "fixed", amount: 2500, description: "" });
    for (const key of [STUB_LIVE_KEYS.securityKey, STUB_LIVE_KEYS.v4Key]) expect(text).not.toContain(key);
    s.stop();
  }
});
