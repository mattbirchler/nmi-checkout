import { test, expect, afterEach } from "bun:test";
import { startTestServer, json, STUB_KEYS } from "./helpers";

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
