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
    ["branding", "cancelUrl", "charge", "content", "fields", "id", "mode", "offerSave", "prefill", "savedCard", "surcharge", "tokenizationKey", "wallets"]);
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
  expect(JSON.parse(text)).toEqual({
    hosted: false, modes: { test: true, live: false }, env: { test: true, live: false }, shared: { test: true, live: false },
    keys: { test: null, live: null }, lanOrigin: null,
  });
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
    ["branding", "cancelUrl", "charge", "content", "fields", "id", "mode", "offerSave", "prefill", "savedCard", "surcharge", "tokenizationKey", "wallets"]);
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

// ---- saved card surcharge quotes -------------------------------------------------------------------------------

const BILLING = { address1: "1 Market St", city: "San Francisco", state: "CA", zip: "94105" };
const savedSurchargeOn = { ...surchargeOn, customer: { vaultId: "vault_ok" } };
const NO_QUOTE = { surcharge: 0, percent: null, reason: "unavailable" };
const surchargeQuote = async (id: string, body: unknown = { billing: BILLING }) => {
  const res = await fetch(`${s.url}/api/checkouts/${id}/surcharge-quote`, json("POST", body));
  return { res, text: await res.text() };
};

test("surcharge quote route quotes the saved card on its vault BIN, and returns no BIN, vault id, request id or key", async () => {
  const surcharge = stubSurcharge();
  s = startTestServer({ keysFor: bothModes, surcharge });
  const { data } = await create(savedSurchargeOn);
  const { res, text } = await surchargeQuote(data.id);
  expect(res.status).toBe(200);
  expect(JSON.parse(text)).toEqual({ surcharge: 75, percent: 3, reason: "merchant_cap" });
  expect(surcharge.quoteCalls).toEqual([{
    v4Key: STUB_LIVE_KEYS.v4Key,
    input: { amount: 2500, bin: "411111", address: { street: "1 Market St", city: "San Francisco", state: "CA", zip: "94105" } },
  }]);
  for (const secret of ["411111", "vault_ok", "req_stub", ...ALL_KEYS]) expect(text).not.toContain(secret);
});

test("surcharge quote route can be called repeatedly and stores and charges nothing", async () => {
  const surcharge = stubSurcharge();
  s = startTestServer({ keysFor: bothModes, surcharge });
  const { data } = await create(savedSurchargeOn);
  const first = await surchargeQuote(data.id);
  const second = await surchargeQuote(data.id);
  expect(second.text).toBe(first.text);
  expect(surcharge.quoteCalls).toHaveLength(2);
  expect(s.calls).toHaveLength(0);
  expect((await (await fetch(`${s.url}/api/checkouts/${data.id}`)).json() as any).config).toEqual(data.config);
});

test("surcharge quote route reports a refused card with the gateway's reason", async () => {
  const surcharge = stubSurcharge({
    quote: async () => ({ allowed: false, amount: 0, percent: null, reason: "non_credit_card", requestId: "req_debit" }),
  });
  s = startTestServer({ keysFor: bothModes, surcharge });
  const { data } = await create(savedSurchargeOn);
  const { text } = await surchargeQuote(data.id);
  expect(JSON.parse(text)).toEqual({ surcharge: 0, percent: null, reason: "non_credit_card" });
  expect(text).not.toContain("req_debit");
});

test("surcharge quote route works out a rate when the quote has none", async () => {
  const surcharge = stubSurcharge({
    quote: async () => ({ allowed: true, amount: 62, percent: null, reason: "merchant_cap", requestId: "req_stub" }),
  });
  s = startTestServer({ keysFor: bothModes, surcharge });
  const { data } = await create(savedSurchargeOn);
  expect(JSON.parse((await surchargeQuote(data.id)).text)).toEqual({ surcharge: 62, percent: 2.48, reason: "merchant_cap" });
});

test("surcharge quote route is zero and unavailable wherever surcharging does not apply, without quoting", async () => {
  const surcharge = stubSurcharge();
  s = startTestServer({ keysFor: bothModes, surcharge });
  const saved = { customer: { vaultId: "vault_ok" } };
  const bodies = [
    { ...fixed, fields: { billingAddress: "required" }, ...saved },
    { ...surchargeOn, surcharge: { enabled: false }, ...saved },
    { name: "Plan", mode: "live", charge: { type: "subscription", amount: 1900, interval: "month" }, ...saved },
    surchargeOn,
    { ...surchargeOn, customer: { vaultId: "vault_deleted" } },
  ];
  for (const body of bodies) {
    const { data } = await create(body);
    const { res, text } = await surchargeQuote(data.id);
    expect(res.status).toBe(200);
    expect(JSON.parse(text)).toEqual(NO_QUOTE);
  }
  expect(surcharge.quoteCalls).toEqual([]);
});

test("surcharge quote route is unavailable when the account has surcharging off or cannot be read", async () => {
  const accounts = [
    stubSurcharge({ getAccount: async () => ({ enabled: false, percent: 3, displayPercent: "3.00" }) }),
    stubSurcharge({ getAccount: async () => null }),
  ];
  for (const surcharge of accounts) {
    s = startTestServer({ keysFor: bothModes, surcharge });
    const { data } = await create(savedSurchargeOn);
    expect(JSON.parse((await surchargeQuote(data.id)).text)).toEqual(NO_QUOTE);
    expect(surcharge.quoteCalls).toEqual([]);
    s.stop();
  }
});

test("surcharge quote route is unavailable when the vault record has no BIN", async () => {
  const gateway = stubGateway();
  gateway.getVaultCustomer = async () => ({ brand: "visa", last4: "1111", exp: "1029", bin: null });
  const surcharge = stubSurcharge();
  s = startTestServer({ keysFor: bothModes, surcharge, gateway });
  const { data } = await create(savedSurchargeOn);
  expect(JSON.parse((await surchargeQuote(data.id)).text)).toEqual(NO_QUOTE);
  expect(surcharge.quoteCalls).toEqual([]);
});

test("surcharge quote route is unavailable when the quote or the vault lookup fails, and logs no key or vault id", async () => {
  const gateway = stubGateway();
  gateway.getVaultCustomer = async (key: string) => { throw new Error(`gateway down for ${key}`); };
  const cases = [
    { surcharge: stubSurcharge({ quote: async (key) => { throw new Error(`down for ${key}`); } }), gateway: stubGateway(), logs: 0 },
    { surcharge: stubSurcharge(), gateway, logs: 1 },
  ];
  for (const c of cases) {
    s = startTestServer({ keysFor: bothModes, surcharge: c.surcharge, gateway: c.gateway });
    const { data } = await create(savedSurchargeOn);
    const logged: string[] = [];
    const error = spyOn(console, "error").mockImplementation((...args: unknown[]) => { logged.push(args.join(" ")); });
    try {
      const { res, text } = await surchargeQuote(data.id);
      expect(res.status).toBe(200);
      expect(JSON.parse(text)).toEqual(NO_QUOTE);
      expect(logged).toHaveLength(c.logs);
      for (const line of logged) for (const secret of [...ALL_KEYS, "vault_ok"]) expect(line).not.toContain(secret);
    } finally {
      error.mockRestore();
    }
    s.stop();
  }
});

test("surcharge quote route quotes a custom amount the server has validated", async () => {
  const surcharge = stubSurcharge();
  s = startTestServer({ keysFor: bothModes, surcharge });
  const { data } = await create({ ...savedSurchargeOn, charge: { type: "custom", minimum: 500 } });
  const ok = await surchargeQuote(data.id, { billing: BILLING, customAmount: 1234 });
  expect(JSON.parse(ok.text)).toEqual({ surcharge: 37, percent: 3, reason: "merchant_cap" });
  expect(surcharge.quoteCalls[0]!.input.amount).toBe(1234);
  for (const customAmount of [499, 12.5, undefined]) {
    const bad = await surchargeQuote(data.id, { billing: BILLING, customAmount });
    expect(bad.res.status).toBe(422);
    expect(JSON.parse(bad.text).errors[0].field).toBe("customAmount");
  }
  expect(surcharge.quoteCalls).toHaveLength(1);
});

test("surcharge quote route validates the address, the JSON and the checkout", async () => {
  const surcharge = stubSurcharge();
  s = startTestServer({ keysFor: bothModes, surcharge });
  const { data } = await create(savedSurchargeOn);
  const missing = await surchargeQuote(data.id, { billing: { ...BILLING, state: " ", zip: "" } });
  expect(missing.res.status).toBe(422);
  expect(JSON.parse(missing.text)).toEqual({ errors: [
    { field: "billing.state", message: "Choose a state" }, { field: "billing.zip", message: "Enter a ZIP code" },
  ] });
  for (const body of [{}, { billing: "CA" }, { billing: { ...BILLING, city: 5 } }, { billing: BILLING, customAmount: "12" }, []]) {
    expect((await surchargeQuote(data.id, body)).res.status).toBe(422);
  }
  const bad = await fetch(`${s.url}/api/checkouts/${data.id}/surcharge-quote`, { method: "POST", body: "{nope" });
  expect(bad.status).toBe(400);
  expect((await surchargeQuote("co_missing")).res.status).toBe(404);
  expect(surcharge.quoteCalls).toEqual([]);
});

test("surcharge quote route quotes a typed card on the BIN it is sent, and never echoes it", async () => {
  const surcharge = stubSurcharge();
  s = startTestServer({ keysFor: bothModes, surcharge });
  const { data } = await create(surchargeOn);
  const { res, text } = await surchargeQuote(data.id, { billing: BILLING, card: "new", bin: "454634" });
  expect(res.status).toBe(200);
  expect(JSON.parse(text)).toEqual({ surcharge: 75, percent: 3, reason: "merchant_cap" });
  expect(surcharge.quoteCalls.map((c) => c.input.bin)).toEqual(["454634"]);
  for (const secret of ["454634", "req_stub", ...ALL_KEYS]) expect(text).not.toContain(secret);
  // Eight digits too. A typed card with no BIN has nothing to be quoted on.
  expect(JSON.parse((await surchargeQuote(data.id, { billing: BILLING, card: "new", bin: "45463411" })).text).surcharge).toBe(75);
  expect(JSON.parse((await surchargeQuote(data.id, { billing: BILLING, card: "new" })).text)).toEqual(NO_QUOTE);
  expect(surcharge.quoteCalls.map((c) => c.input.bin)).toEqual(["454634", "45463411"]);
});

test("surcharge quote route: the saved card is quoted on its vault BIN whatever BIN the body carries", async () => {
  const surcharge = stubSurcharge();
  s = startTestServer({ keysFor: bothModes, surcharge });
  const { data } = await create(savedSurchargeOn);
  // Saved is the default, so a caller from before `card` existed is answered as it was.
  await surchargeQuote(data.id, { billing: BILLING, bin: "45463411" });
  await surchargeQuote(data.id, { billing: BILLING, card: "saved", bin: "45463411" });
  // "Use a different card" on the same checkout: the typed card's BIN, not the vault's.
  await surchargeQuote(data.id, { billing: BILLING, card: "new", bin: "45463411" });
  expect(surcharge.quoteCalls.map((c) => c.input.bin)).toEqual(["411111", "411111", "45463411"]);
});

test("surcharge quote route refuses a malformed BIN or card, and has the pay route's address limits", async () => {
  const surcharge = stubSurcharge();
  s = startTestServer({ keysFor: bothModes, surcharge });
  const { data } = await create(surchargeOn);
  for (const body of [
    { billing: BILLING, card: "new", bin: "12345" }, { billing: BILLING, card: "new", bin: "123456789" },
    { billing: BILLING, card: "new", bin: "45463a" }, { billing: BILLING, card: "new", bin: 454634 },
    { billing: BILLING, card: "other", bin: "454634" },
    { billing: { ...BILLING, city: "x".repeat(61) } }, { billing: { ...BILLING, state: "x".repeat(41) } },
    { billing: { ...BILLING, zip: "9".repeat(21) } }, { billing: { ...BILLING, address1: "x".repeat(101) } },
  ]) {
    expect((await surchargeQuote(data.id, body)).res.status).toBe(422);
  }
  const widest = { address1: "x".repeat(100), city: "x".repeat(60), state: "x".repeat(40), zip: "9".repeat(20) };
  expect((await surchargeQuote(data.id, { billing: widest, card: "new", bin: "454634" })).res.status).toBe(200);
  expect(surcharge.quoteCalls).toHaveLength(1);
});

test("surcharge quote route: an invalid custom amount is 422 even where surcharging does not apply", async () => {
  const surcharge = stubSurcharge();
  s = startTestServer({ keysFor: bothModes, surcharge });
  const custom = { name: "Donation", charge: { type: "custom", minimum: 500 }, fields: { billingAddress: "required" } };
  for (const config of [custom, { ...custom, mode: "live", surcharge: { enabled: true } }]) {
    const { data } = await create(config);
    for (const amount of [undefined, 499, 12.5, 100_000_000]) {
      const { res, text } = await surchargeQuote(data.id, { billing: BILLING, card: "new", bin: "454634", customAmount: amount });
      expect(res.status).toBe(422);
      expect(JSON.parse(text).errors[0].field).toBe("customAmount");
    }
  }
  // A valid amount on the test checkout is still no quote.
  const { data } = await create(custom);
  expect(JSON.parse((await surchargeQuote(data.id, { billing: BILLING, customAmount: 500 })).text)).toEqual(NO_QUOTE);
  expect(surcharge.quoteCalls).toEqual([]);
});

test("surcharge quote route: a quote that never arrives, or one over the ceiling, is no surcharge", async () => {
  s = startTestServer({ keysFor: bothModes, surcharge: stubSurcharge({ quote: () => new Promise(() => {}) }), surchargeLimitMs: 30 });
  let made = await create(surchargeOn);
  expect(JSON.parse((await surchargeQuote(made.data.id, { billing: BILLING, card: "new", bin: "454634" })).text)).toEqual(NO_QUOTE);
  s.stop();
  const tooMuch = async () => ({ allowed: true, amount: 5_000_000, percent: 3, reason: "merchant_cap", requestId: "req" });
  s = startTestServer({ keysFor: bothModes, surcharge: stubSurcharge({ quote: tooMuch }) });
  made = await create(surchargeOn);
  expect(JSON.parse((await surchargeQuote(made.data.id, { billing: BILLING, card: "new", bin: "454634" })).text)).toEqual(NO_QUOTE);
});

test("the phase 3 saved card route and the public view still hide the BIN on a surcharging checkout", async () => {
  s = startTestServer({ keysFor: bothModes });
  const { data } = await create(savedSurchargeOn);
  for (const path of ["saved-card", "public"]) {
    const text = await (await fetch(`${s.url}/api/checkouts/${data.id}/${path}`)).text();
    expect(text).toContain('"last4":"1111"');
    for (const secret of ["411111", "vault_ok", "bin"]) expect(text).not.toContain(secret);
  }
});

test("a checkout stored by an older version still loads for customers and for the builder", async () => {
  s = startTestServer();
  const { data } = await create(fixed);
  const { redirects: _r, receipt: _e, ...older } = s.db.getCheckout(data.id)!.config as any;
  const { orderId: _o, poNumber: _p, ...fields } = older.fields;
  s.db.updateCheckout(data.id, { ...older, fields } as any);

  const pub = await fetch(`${s.url}/api/checkouts/${data.id}/public`);
  expect(pub.status).toBe(200);
  expect((await pub.json() as any).cancelUrl).toBeNull();
  const full = await fetch(`${s.url}/api/checkouts/${data.id}`);
  expect((await full.json() as any).config.receipt).toEqual({ email: false });
});
