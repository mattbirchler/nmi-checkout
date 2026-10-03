import { test, expect, afterEach } from "bun:test";
import { BuilderLocalOnly, HttpError, merchantApi } from "../src/web/merchant/api";
import { BUILDER_LOCAL_ONLY } from "../src/shared/access";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const answer = (body: unknown, status: number) => { globalThis.fetch = (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch; };

test("a merchant route that answers only the server's own machine is its own kind of failure", async () => {
  answer({ error: BUILDER_LOCAL_ONLY }, 403);
  await expect(merchantApi.listCheckouts()).rejects.toBeInstanceOf(BuilderLocalOnly);
  await expect(merchantApi.getCheckout("co_1")).rejects.toBeInstanceOf(BuilderLocalOnly);
  await expect(merchantApi.getTemplates()).rejects.toBeInstanceOf(BuilderLocalOnly);
  await expect(merchantApi.getAccount()).rejects.toBeInstanceOf(BuilderLocalOnly);
  await expect(merchantApi.getCheckout("co_1")).rejects.toThrow(BUILDER_LOCAL_ONLY);
});

test("any other 403, and any other failure, is still a plain HTTP error", async () => {
  answer({ error: "Forbidden by something else" }, 403);
  const other = await merchantApi.listCheckouts().catch((e) => e);
  expect(other).toBeInstanceOf(HttpError);
  expect(other).not.toBeInstanceOf(BuilderLocalOnly);
  expect(other.status).toBe(403);
  globalThis.fetch = (async () => new Response("<html>nope</html>", { status: 403 })) as unknown as typeof fetch;
  expect(await merchantApi.listCheckouts().catch((e) => e)).not.toBeInstanceOf(BuilderLocalOnly);
  answer({ error: "Something went wrong." }, 500);
  expect((await merchantApi.listCheckouts().catch((e) => e)).status).toBe(500);
});

test("a checkout that is not there is still null, not a failure", async () => {
  answer({ error: "Not found" }, 404);
  expect(await merchantApi.getCheckout("co_1")).toBeNull();
});
