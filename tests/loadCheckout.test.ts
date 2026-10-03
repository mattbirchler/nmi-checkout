import { test, expect, afterEach } from "bun:test";
import { fetchPublicCheckout } from "../src/web/checkout/api";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const answer = (body: unknown, status: number) => { globalThis.fetch = (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch; };

test("a checkout that loads is its public view", async () => {
  answer({ id: "co_1", mode: "test" }, 200);
  expect(await fetchPublicCheckout("co_1")).toEqual({ id: "co_1", mode: "test" } as any);
});

test("a checkout the server does not have is null: the link is wrong or it was removed", async () => {
  answer({ error: "Not found" }, 404);
  expect(await fetchPublicCheckout("co_missing")).toBeNull();
});

test("a request that fails, or a server that is in trouble, is a failure to load and not a missing checkout", async () => {
  globalThis.fetch = (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;
  await expect(fetchPublicCheckout("co_1")).rejects.toThrow();
  answer({ error: "Something went wrong." }, 500);
  await expect(fetchPublicCheckout("co_1")).rejects.toThrow();
  answer({ status: "error" }, 429);
  await expect(fetchPublicCheckout("co_1")).rejects.toThrow();
  // A body that is not JSON (a proxy's error page with a 200).
  globalThis.fetch = (async () => new Response("<html>", { status: 200 })) as unknown as typeof fetch;
  await expect(fetchPublicCheckout("co_1")).rejects.toThrow();
});
