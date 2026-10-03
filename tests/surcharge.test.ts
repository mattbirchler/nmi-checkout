import { test, expect } from "bun:test";
import { createSurchargeClient, cachedAccountLookup, toCentsFloor } from "../src/server/surcharge";

const KEY = "stub-v4-key-7c1";
const UNAVAILABLE = { allowed: false, amount: 0, percent: null, reason: "unavailable", requestId: null };
const address = { street: "123 Main St", city: "Austin", state: "TX", zip: "78701" };
const input = { amount: 2500, bin: "45463411", address };

type Call = { url: string; init: RequestInit };

/** A fetch that answers every request the same way and records what it was sent. Nothing reaches the network. */
function stubFetch(respond: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string | URL | Request, init: RequestInit = {}) => {
    const call = { url: String(url), init };
    calls.push(call);
    return respond(call);
  }) as typeof fetch;
  return { calls, fetchImpl };
}
const replying = (body: unknown, status = 200) => stubFetch(() => Response.json(body, { status }));
const header = (call: Call, name: string) => new Headers(call.init.headers).get(name);

const eligibility = (surcharge: unknown, applied_cap: unknown, request_id: unknown = "req-1") =>
  ({ surcharge, applied_cap, request_id, card: { brand: "visa", type: "credit", bin: "454634" } });
const allowed = (max_percent: number | null, max_amount: number | null) =>
  ({ allowed: true, max_percent, max_amount, currency: "USD" });
const rejected = { allowed: false, max_percent: null, max_amount: null, currency: "USD" };

test("toCentsFloor rounds down to the cent and survives binary float error", () => {
  const cases: [number, number][] = [
    [0.57, 57], [0.29, 29], [1.15, 115], [9.96, 996], [0.625, 62], [0, 0], [12, 1200], [19.99, 1999], [1234.56, 123456],
  ];
  for (const [dollars, cents] of cases) expect(toCentsFloor(dollars)).toBe(cents);
});

test("toCentsFloor gives zero for negative, NaN and infinite amounts", () => {
  for (const bad of [-0.01, -5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) expect(toCentsFloor(bad)).toBe(0);
});

test("getAccount reads an enabled account with a fixed rate", async () => {
  const { calls, fetchImpl } = replying({ surcharge: { enabled: true, label: "Surcharge", type: "percentage", value: "3.00" } });
  expect(await createSurchargeClient(fetchImpl).getAccount(KEY)).toEqual({ enabled: true, percent: 3, displayPercent: "3.00" });
  expect(calls).toHaveLength(1);
  expect(calls[0]!.url).toBe("https://secure.nmi.com/api/v4/customer_fees/config");
  expect(calls[0]!.init.method ?? "GET").toBe("GET");
  expect(header(calls[0]!, "Authorization")).toBe(KEY);
  expect(calls[0]!.url).not.toContain(KEY);
  expect(calls[0]!.init.signal).toBeInstanceOf(AbortSignal);
});

test("getAccount shows two decimals for the configured rate", async () => {
  const { fetchImpl } = replying({ surcharge: { enabled: true, value: "2.5" } });
  expect(await createSurchargeClient(fetchImpl).getAccount(KEY)).toEqual({ enabled: true, percent: 2.5, displayPercent: "2.50" });
});

test("getAccount treats a null rate as a variable plan with a 3.00 maximum", async () => {
  const { fetchImpl } = replying({ surcharge: { enabled: true, value: null } });
  expect(await createSurchargeClient(fetchImpl).getAccount(KEY)).toEqual({ enabled: true, percent: null, displayPercent: "3.00" });
});

test("getAccount reads a disabled account", async () => {
  const { fetchImpl } = replying({ surcharge: { enabled: false, value: "3.00" } });
  expect(await createSurchargeClient(fetchImpl).getAccount(KEY)).toMatchObject({ enabled: false });
});

test("getAccount returns null on any failure", async () => {
  const failures = [
    replying({ errorCode: "NM_EX_AUTHENTICATION_FAILED" }, 401),
    replying({ message: "down" }, 500),
    stubFetch(() => { throw new TypeError(`network error for ${KEY}`); }),
    stubFetch(() => new Response("<html>not json", { status: 200 })),
    replying({}),
    replying({ surcharge: null }),
    replying({ surcharge: { enabled: "yes", value: "3.00" } }),
    replying({ surcharge: { enabled: true, value: "lots" } }),
    replying({ surcharge: { enabled: true, value: "-1.00" } }),
    replying(null),
  ];
  for (const { fetchImpl } of failures) expect(await createSurchargeClient(fetchImpl).getAccount(KEY)).toBeNull();
});

test("getAccount returns null without a request when there is no key", async () => {
  const { calls, fetchImpl } = replying({ surcharge: { enabled: true, value: "3.00" } });
  expect(await createSurchargeClient(fetchImpl).getAccount("")).toBeNull();
  expect(calls).toHaveLength(0);
});

test("quote sends the documented body with the key in the Authorization header only", async () => {
  const { calls, fetchImpl } = replying(eligibility(allowed(2.49, 0.62), "merchant_cap"));
  await createSurchargeClient(fetchImpl).quote(KEY, input);
  expect(calls).toHaveLength(1);
  const call = calls[0]!;
  expect(call.url).toBe("https://secure.nmi.com/api/v4/surcharge/eligibility");
  expect(call.init.method).toBe("POST");
  expect(header(call, "Authorization")).toBe(KEY);
  expect(header(call, "Content-Type")).toBe("application/json");
  expect(call.url).not.toContain(KEY);
  expect(String(call.init.body)).not.toContain(KEY);
  expect(call.init.signal).toBeInstanceOf(AbortSignal);
  expect(JSON.parse(String(call.init.body))).toEqual({
    amount: 25, currency: "USD", card_number: "45463411", entry_mode: "keyed", recurring: "no",
    transaction_address: { street: "123 Main St", city: "Austin", state: "TX", zip: "78701" },
  });
});

test("quote sends the amount in dollars without float drift", async () => {
  const sent: [number, string][] = [[1999, "19.99"], [2500, "25"], [57, "0.57"], [123456, "1234.56"], [1, "0.01"], [110, "1.1"]];
  for (const [cents, dollars] of sent) {
    const { calls, fetchImpl } = replying(eligibility(rejected, "non_credit_card"));
    await createSurchargeClient(fetchImpl).quote(KEY, { ...input, amount: cents });
    expect(String(calls[0]!.init.body)).toContain(`"amount":${dollars},`);
  }
});

test("quote parses an allowed credit card", async () => {
  const { fetchImpl } = replying(eligibility(allowed(2.49, 0.62), "merchant_cap", "a1b2"));
  expect(await createSurchargeClient(fetchImpl).quote(KEY, input))
    .toEqual({ allowed: true, amount: 62, percent: 2.49, reason: "merchant_cap", requestId: "a1b2" });
});

test("quote allows each of the four recognized caps and rounds the amount down", async () => {
  for (const cap of ["legal_cap", "card_brand_cap", "merchant_cap", "cost_of_acceptance"]) {
    const { fetchImpl } = replying(eligibility(allowed(2.5, 0.625), cap));
    expect(await createSurchargeClient(fetchImpl).quote(KEY, input))
      .toEqual({ allowed: true, amount: 62, percent: 2.5, reason: cap, requestId: "req-1" });
  }
});

test("quote reports a non-credit card as not allowed, with the reason", async () => {
  const { fetchImpl } = replying(eligibility(rejected, "non_credit_card", "a1b2"));
  expect(await createSurchargeClient(fetchImpl).quote(KEY, { ...input, bin: "45397850" }))
    .toEqual({ allowed: false, amount: 0, percent: null, reason: "non_credit_card", requestId: "a1b2" });
});

test("quote does not allow a surcharge under a cap it does not recognize, even when the gateway says allowed", async () => {
  const { fetchImpl } = replying(eligibility(allowed(3, 0.75), "some_new_cap"));
  expect(await createSurchargeClient(fetchImpl).quote(KEY, input))
    .toEqual({ allowed: false, amount: 0, percent: null, reason: "some_new_cap", requestId: "req-1" });
});

test("quote is unavailable when the gateway allows a surcharge without a usable amount", async () => {
  for (const amount of [null, Number.NaN, -1, "0.62"]) {
    const { fetchImpl } = replying(eligibility({ allowed: true, max_percent: 3, max_amount: amount }, "legal_cap"));
    expect(await createSurchargeClient(fetchImpl).quote(KEY, input)).toEqual(UNAVAILABLE);
  }
});

test("quote does not allow a surcharge that rounds down to nothing", async () => {
  const { fetchImpl } = replying(eligibility(allowed(3, 0.004), "legal_cap"));
  expect(await createSurchargeClient(fetchImpl).quote(KEY, { ...input, amount: 10 }))
    .toEqual({ allowed: false, amount: 0, percent: null, reason: "legal_cap", requestId: "req-1" });
});

test("quote keeps a missing percent or request id as null", async () => {
  const { fetchImpl } = replying({ surcharge: { allowed: true, max_amount: 0.75 }, applied_cap: "legal_cap" });
  expect(await createSurchargeClient(fetchImpl).quote(KEY, input))
    .toEqual({ allowed: true, amount: 75, percent: null, reason: "legal_cap", requestId: null });
});

test("quote is unavailable on an error status, a network error, bad JSON or a malformed body, and never throws", async () => {
  const failures = [
    replying({ type: "validationError", errorCode: "E_INVALID_SUBMISSION" }, 422),
    replying({ message: "down" }, 500),
    replying({ errorCode: "NM_EX_AUTHENTICATION_FAILED" }, 401),
    stubFetch(() => { throw new TypeError(`network error for ${KEY}`); }),
    stubFetch(() => new Response("{not json", { status: 200 })),
    stubFetch(() => new Response("", { status: 200 })),
    replying({ applied_cap: "legal_cap", request_id: "req-1" }),
    replying({ surcharge: null, applied_cap: "legal_cap" }),
    replying({ surcharge: { allowed: "true", max_amount: 0.62 }, applied_cap: "legal_cap" }),
    replying({ surcharge: { allowed: true, max_percent: 3, max_amount: 0.62 } }),
    replying({ surcharge: rejected }),
    replying(null),
    replying([]),
  ];
  for (const { fetchImpl } of failures) expect(await createSurchargeClient(fetchImpl).quote(KEY, input)).toEqual(UNAVAILABLE);
});

test("quote gives up when the gateway does not answer in time", async () => {
  let aborted = false;
  const hanging = ((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init.signal!.addEventListener("abort", () => { aborted = true; reject(init.signal!.reason); });
  })) as unknown as typeof fetch;
  expect(await createSurchargeClient(hanging, 20).quote(KEY, input)).toEqual(UNAVAILABLE);
  expect(aborted).toBe(true);
  expect(await createSurchargeClient(hanging, 20).getAccount(KEY)).toBeNull();
});

test("quote refuses a BIN that is not 6 to 8 digits, a bad amount or a missing key, without a request", async () => {
  const { calls, fetchImpl } = replying(eligibility(allowed(3, 0.75), "legal_cap"));
  const client = createSurchargeClient(fetchImpl);
  for (const bin of ["", "41111", "411111111", "4111 11", "41111a", "4111111111111111"])
    expect(await client.quote(KEY, { ...input, bin })).toEqual(UNAVAILABLE);
  for (const amount of [0, -100, 25.5, Number.NaN, Number.POSITIVE_INFINITY])
    expect(await client.quote(KEY, { ...input, amount })).toEqual(UNAVAILABLE);
  expect(await client.quote("", input)).toEqual(UNAVAILABLE);
  expect(calls).toHaveLength(0);
  for (const bin of ["411111", "4111111", "41111111"]) expect((await client.quote(KEY, { ...input, bin })).allowed).toBe(true);
  expect(calls).toHaveLength(3);
});

test("the cached lookup asks the gateway once a minute per mode", async () => {
  let now = 1_000_000;
  const asked: string[] = [];
  const account = { enabled: true, percent: 3, displayPercent: "3.00" };
  const lookup = cachedAccountLookup(async (key) => { asked.push(key); return account; }, () => now);
  expect(await lookup("live", "live-key")).toEqual(account);
  expect(await lookup("live", "live-key")).toEqual(account);
  expect(asked).toEqual(["live-key"]);
  expect(await lookup("test", "test-key")).toEqual(account);
  expect(asked).toEqual(["live-key", "test-key"]);
  now += 59_000;
  await lookup("live", "live-key");
  expect(asked).toHaveLength(2);
  now += 2_000;
  await lookup("live", "live-key");
  expect(asked).toEqual(["live-key", "test-key", "live-key"]);
});

test("the cached lookup shares one request between simultaneous callers", async () => {
  let asked = 0;
  const lookup = cachedAccountLookup(async () => { asked++; await Bun.sleep(5); return null; }, () => 0);
  expect(await Promise.all([lookup("live", "k"), lookup("live", "k"), lookup("live", "k")])).toEqual([null, null, null]);
  expect(asked).toBe(1);
});

test("the cached lookup retries a failure sooner than a success, and turns a throw into null", async () => {
  let now = 0;
  let asked = 0;
  const lookup = cachedAccountLookup(async () => { asked++; if (asked === 1) throw new Error("down"); return null; }, () => now);
  expect(await lookup("live", "k")).toBeNull();
  now += 9_000;
  expect(await lookup("live", "k")).toBeNull();
  expect(asked).toBe(1);
  now += 2_000;
  expect(await lookup("live", "k")).toBeNull();
  expect(asked).toBe(2);
});
