import { test, expect, afterEach, spyOn } from "bun:test";
import { startTestServer, json, stubGateway, STUB_KEYS } from "./helpers";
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
    ["branding", "charge", "content", "fields", "id", "mode", "offerSave", "savedCard", "tokenizationKey"]);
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
