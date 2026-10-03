import { test, expect } from "bun:test";
import { cachedVaultLookup } from "../src/server/vaultCache";
import type { VaultCustomer } from "../src/server/gateway";

const CARD: VaultCustomer = { brand: "visa", last4: "1111", exp: "1029", bin: "411111" };

function counted(answer: (vaultId: string) => Promise<VaultCustomer | null> = async () => CARD) {
  const calls: { key: string; vaultId: string }[] = [];
  const lookup = async (key: string, vaultId: string) => { calls.push({ key, vaultId }); return answer(vaultId); };
  return { calls, lookup };
}

test("a card is looked up once and remembered for a minute", async () => {
  let now = 0;
  const { calls, lookup } = counted();
  const cached = cachedVaultLookup(lookup, () => now);
  expect(await cached("test", "key", "v1")).toEqual(CARD);
  now = 59_999;
  expect(await cached("test", "key", "v1")).toEqual(CARD);
  expect(calls).toHaveLength(1);
  now = 60_000;
  expect(await cached("test", "key", "v1")).toEqual(CARD);
  expect(calls).toHaveLength(2);
});

test("an entry belongs to a mode and a vault id", async () => {
  const { calls, lookup } = counted();
  const cached = cachedVaultLookup(lookup, () => 0);
  await cached("test", "key-t", "v1");
  await cached("live", "key-l", "v1");
  await cached("test", "key-t", "v2");
  await cached("test", "key-t", "v1");
  expect(calls).toEqual([{ key: "key-t", vaultId: "v1" }, { key: "key-l", vaultId: "v1" }, { key: "key-t", vaultId: "v2" }]);
});

test("a customer the vault does not have is remembered too", async () => {
  const { calls, lookup } = counted(async () => null);
  const cached = cachedVaultLookup(lookup, () => 0);
  expect(await cached("test", "key", "gone")).toBeNull();
  expect(await cached("test", "key", "gone")).toBeNull();
  expect(calls).toHaveLength(1);
});

test("simultaneous callers share one request", async () => {
  let release!: (c: VaultCustomer) => void;
  const { calls, lookup } = counted(() => new Promise((resolve) => { release = resolve; }));
  const cached = cachedVaultLookup(lookup, () => 0);
  const both = Promise.all([cached("test", "key", "v1"), cached("test", "key", "v1")]);
  await Promise.resolve();
  await Promise.resolve();
  release(CARD);
  expect(await both).toEqual([CARD, CARD]);
  expect(calls).toHaveLength(1);
});

test("a lookup that fails is not remembered: the next caller asks again", async () => {
  let fail = true;
  const { calls, lookup } = counted(async () => { if (fail) throw new Error("gateway down"); return CARD; });
  const cached = cachedVaultLookup(lookup, () => 0);
  await expect(cached("test", "key", "v1")).rejects.toThrow("gateway down");
  fail = false;
  expect(await cached("test", "key", "v1")).toEqual(CARD);
  expect(calls).toHaveLength(2);
});

test("entries past their minute are dropped when another card is looked up", async () => {
  let now = 0;
  const { lookup } = counted();
  const cached = cachedVaultLookup(lookup, () => now);
  for (let i = 0; i < 20; i++) await cached("test", "key", `v${i}`);
  expect(cached.size()).toBe(20);
  now = 60_000;
  await cached("test", "key", "another");
  expect(cached.size()).toBe(1);
});
