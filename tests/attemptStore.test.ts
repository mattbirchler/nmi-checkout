import { test, expect } from "bun:test";
import { attemptStore } from "../src/web/checkout/attemptStore";

function fakeStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, v); },
    removeItem: (k: string) => { data.delete(k); },
  };
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

test("creates an attempt id and stores it under a key that includes the checkout id", () => {
  const storage = fakeStorage();
  const id = attemptStore("co_1", storage).get();
  expect(id).toMatch(UUID);
  expect([...storage.data.entries()]).toEqual([[expect.stringContaining("co_1"), id]]);
});

test("a reload reuses the stored id, and checkouts do not share one", () => {
  const storage = fakeStorage();
  const first = attemptStore("co_1", storage).get();
  expect(attemptStore("co_1", storage).get()).toBe(first);
  expect(attemptStore("co_2", storage).get()).not.toBe(first);
});

test("renew replaces the stored id", () => {
  const storage = fakeStorage();
  const store = attemptStore("co_1", storage);
  const first = store.get();
  const second = store.renew();
  expect(second).toMatch(UUID);
  expect(second).not.toBe(first);
  expect(store.get()).toBe(second);
  expect(attemptStore("co_1", storage).get()).toBe(second);
});

test("clear forgets the stored id, so the next load starts a new attempt", () => {
  const storage = fakeStorage();
  const store = attemptStore("co_1", storage);
  const first = store.get();
  store.clear();
  expect(storage.data.size).toBe(0);
  expect(store.get()).toBe(first);
  expect(attemptStore("co_1", storage).get()).not.toBe(first);
});

test("a stored value that is not an attempt id is replaced", () => {
  const storage = fakeStorage();
  storage.setItem("nmi-checkout:attempt:co_1", "garbage");
  const id = attemptStore("co_1", storage).get();
  expect(id).toMatch(UUID);
  expect(storage.getItem("nmi-checkout:attempt:co_1")).toBe(id);
});

test("blocked or missing storage falls back to an id kept in memory", () => {
  const throwing = {
    getItem: () => { throw new Error("denied"); },
    setItem: () => { throw new Error("denied"); },
    removeItem: () => { throw new Error("denied"); },
  };
  for (const storage of [throwing, null]) {
    const store = attemptStore("co_1", storage);
    const first = store.get();
    expect(first).toMatch(UUID);
    expect(store.get()).toBe(first);
    expect(store.renew()).not.toBe(first);
    expect(() => store.clear()).not.toThrow();
  }
});
