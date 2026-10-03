import { test, expect, afterEach } from "bun:test";
import { QUOTE_LIMIT_MS, requestSurchargeQuote } from "../src/web/checkout/api";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const body = { card: "new" as const, bin: "454634", billing: { address1: "1 Market St", city: "San Francisco", state: "CA", zip: "94105" } };
const answer = (json: unknown, status = 200) => (async () => new Response(JSON.stringify(json), { status })) as unknown as typeof fetch;
/** A server that never answers: the request ends only when it is aborted. */
const silent = (seen: { aborted: boolean }) => ((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
  init.signal!.addEventListener("abort", () => { seen.aborted = true; reject(new DOMException("aborted", "AbortError")); });
})) as unknown as typeof fetch;

test("the page waits four seconds for a quote, less than the server's own limit", () => {
  expect(QUOTE_LIMIT_MS).toBe(4_000);
});

test("a quote that does not come within the limit is given up, and the request is aborted", async () => {
  const seen = { aborted: false };
  globalThis.fetch = silent(seen);
  const started = Date.now();
  expect(await requestSurchargeQuote("co_1", body, undefined, 30)).toBeNull();
  expect(seen.aborted).toBe(true);
  expect(Date.now() - started).toBeLessThan(1_000);
});

test("the caller's own signal still ends the request", async () => {
  const seen = { aborted: false };
  globalThis.fetch = silent(seen);
  const abort = new AbortController();
  const waiting = requestSurchargeQuote("co_1", body, abort.signal, 5_000);
  abort.abort();
  expect(await waiting).toBeNull();
  expect(seen.aborted).toBe(true);
});

test("an answer in time is the quote, with the server's reason turned into what the page says", async () => {
  globalThis.fetch = answer({ surcharge: 62, percent: 2.49, reason: "merchant_cap" });
  expect(await requestSurchargeQuote("co_1", body)).toEqual({ amount: 62, percent: 2.49, note: "none" });
  globalThis.fetch = answer({ surcharge: 0, percent: null, reason: "state_prohibition" });
  expect(await requestSurchargeQuote("co_1", body)).toEqual({ amount: 0, percent: null, note: "address" });
  globalThis.fetch = answer({ surcharge: 0, percent: null, reason: "non_credit_card" });
  expect(await requestSurchargeQuote("co_1", body)).toEqual({ amount: 0, percent: null, note: "not_credit" });
  globalThis.fetch = answer({ surcharge: 0, percent: null, reason: "unavailable" });
  expect(await requestSurchargeQuote("co_1", body)).toEqual({ amount: 0, percent: null, note: "none" });
});

test("an answer the page cannot read is no quote", async () => {
  for (const fetcher of [answer({ error: "no" }, 500), answer({ surcharge: -1 }), answer({ surcharge: "62" }), answer("nope")]) {
    globalThis.fetch = fetcher;
    expect(await requestSurchargeQuote("co_1", body)).toBeNull();
  }
});

test("a refusal for too many requests is no quote", async () => {
  globalThis.fetch = answer({ status: "error", message: "Too many attempts. Wait a minute and try again." }, 429);
  expect(await requestSurchargeQuote("co_1", body)).toBeNull();
});
