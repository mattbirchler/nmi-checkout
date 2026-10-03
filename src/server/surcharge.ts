/*
  The gateway's v4 surcharge API: whether an account has surcharging on, and what surcharge a given card may carry.
  Both calls are read-only. Neither function throws, because a surcharge check must never block a sale: any
  failure means no surcharge. The v4 key rides in the request headers, so the one thing logged here (a quote
  over the ceiling) is built from the amounts and the gateway's request id alone, never from a request or an error.
*/
const BASE = "https://secure.nmi.com/api/v4";
const TIMEOUT_MS = 8_000;
/** The account setting is read while a page loads, so it gets less time than a quote does. */
const ACCOUNT_TIMEOUT_MS = 2_000;

/** Whatever the gateway answers, a surcharge above this share of the amount is never charged. */
const CEILING_PERCENT = 4;
/** The most a surcharge on `amount` cents may be, in cents, rounded down. In whole numbers, so 4% of 2500 is exactly 100. */
export const surchargeCeiling = (amount: number): number => Math.floor(amount * CEILING_PERCENT / 100);

/** A variable plan has no single rate; the page shows this as the most a card could be surcharged. */
const VARIABLE_PLAN_PERCENT = "3.00";

/** The rules that permit a surcharge. Any other `applied_cap`, including one added later, means no surcharge. */
const PERMITTING_CAPS = new Set(["legal_cap", "card_brand_cap", "merchant_cap", "cost_of_acceptance"]);

/** `percent` is null on a variable plan, where `displayPercent` is "3.00". */
export type AccountSurcharge = { enabled: boolean; percent: number | null; displayPercent: string };

/** `amount` is in cents, and zero when a surcharge is not allowed. */
export type SurchargeQuote = { allowed: boolean; amount: number; percent: number | null; reason: string; requestId: string | null };

export type QuoteInput = {
  /** The amount before any surcharge, in cents. */
  amount: number;
  /** The first 6 to 8 digits of the card number. */
  bin: string;
  address: { street: string; city: string; state: string; zip: string };
};

const UNAVAILABLE: SurchargeQuote = { allowed: false, amount: 0, percent: null, reason: "unavailable", requestId: null };

/** Dollars to cents, rounded down. The small nudge undoes binary float error (1.15 * 100 is 114.99999999999999). */
export function toCentsFloor(amount: number): number {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  return Math.floor(amount * 100 + 1e-6);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const finiteOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function parseAccount(body: unknown): AccountSurcharge | null {
  const s = isObject(body) ? body.surcharge : null;
  if (!isObject(s) || typeof s.enabled !== "boolean") return null;
  if (s.value === null || s.value === undefined)
    return { enabled: s.enabled, percent: null, displayPercent: VARIABLE_PLAN_PERCENT };
  const percent = typeof s.value === "string" && s.value.trim() !== "" ? Number(s.value) : finiteOrNull(s.value);
  if (percent === null || !Number.isFinite(percent) || percent < 0) return null;
  return { enabled: s.enabled, percent, displayPercent: percent.toFixed(2) };
}

/** `base` is the amount the quote was asked for, in cents. */
function parseQuote(body: unknown, base: number): SurchargeQuote {
  if (!isObject(body) || !isObject(body.surcharge)) return UNAVAILABLE;
  const { allowed, max_amount, max_percent } = body.surcharge;
  const reason = body.applied_cap;
  if (typeof allowed !== "boolean" || typeof reason !== "string" || reason === "") return UNAVAILABLE;
  const requestId = typeof body.request_id === "string" && body.request_id !== "" ? body.request_id : null;
  const refused: SurchargeQuote = { allowed: false, amount: 0, percent: null, reason, requestId };
  if (!allowed || !PERMITTING_CAPS.has(reason)) return refused;
  const dollars = finiteOrNull(max_amount);
  if (dollars === null || dollars < 0) return UNAVAILABLE;
  const amount = toCentsFloor(dollars);
  if (amount < 1) return refused;
  if (amount > surchargeCeiling(base)) {
    console.error(`[surcharge] quote of ${amount} cents on ${base} cents is over the ${CEILING_PERCENT}% ceiling, so no surcharge applies (eligibility request ${requestId ?? "unknown"})`);
    return UNAVAILABLE;
  }
  return { allowed: true, amount, percent: finiteOrNull(max_percent), reason, requestId };
}

export function createSurchargeClient(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = TIMEOUT_MS,
  accountTimeoutMs: number = Math.min(timeoutMs, ACCOUNT_TIMEOUT_MS),
) {
  /** The parsed body of a 2xx response, or undefined for anything else. */
  async function request(v4Key: string, path: string, limitMs: number, body?: unknown): Promise<unknown> {
    if (!v4Key) return undefined;
    try {
      const res = await fetchImpl(`${BASE}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { Authorization: v4Key, "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(limitMs),
      });
      if (!res.ok) return undefined;
      return await res.json();
    } catch {
      return undefined;
    }
  }

  return {
    /** The account's surcharge setting, or null when it could not be read. */
    async getAccount(v4Key: string): Promise<AccountSurcharge | null> {
      return parseAccount(await request(v4Key, "/customer_fees/config", accountTimeoutMs));
    },

    /** The most this card may be surcharged on this amount at this address. Advisory: it creates nothing at the gateway. */
    async quote(v4Key: string, input: QuoteInput): Promise<SurchargeQuote> {
      if (!/^\d{6,8}$/.test(input.bin) || !Number.isSafeInteger(input.amount) || input.amount < 1) return UNAVAILABLE;
      const { street, city, state, zip } = input.address;
      return parseQuote(await request(v4Key, "/surcharge/eligibility", timeoutMs, {
        // Integer cents over 100 is the nearest double to the decimal amount, so 1999 goes out as 19.99.
        amount: input.amount / 100,
        currency: "USD",
        card_number: input.bin,
        entry_mode: "keyed",
        recurring: "no",
        transaction_address: { street, city, state, zip },
      }), input.amount);
    },
  };
}
export type SurchargeClient = ReturnType<typeof createSurchargeClient>;

const CACHE_MS = 60_000;
/** A failed lookup is kept for less time, so an outage neither stalls every page load nor outlasts itself by a minute. */
const FAILURE_CACHE_MS = 10_000;

/** Longer than the client's own limit, so this only ends a lookup the client failed to end itself. */
const PENDING_LIMIT_MS = ACCOUNT_TIMEOUT_MS + 1_000;

/**
  Remembers an account's setting for a minute, so a page load does not cost a gateway call. An entry belongs to a
  mode and the key it was asked with (held in memory only), so a changed key is never answered from the old one.
  Simultaneous callers share one request, and a request that never settles counts as a failure after
  `pendingLimitMs`, so it cannot hold up every later caller. The clock and that limit are parameters so tests can set them.
*/
export function cachedAccountLookup(
  getAccount: SurchargeClient["getAccount"], now: () => number = Date.now, pendingLimitMs: number = PENDING_LIMIT_MS,
) {
  const cache = new Map<string, { expires: number; value: Promise<AccountSurcharge | null> }>();
  return (mode: "test" | "live", v4Key: string): Promise<AccountSurcharge | null> => {
    const id = `${mode}:${v4Key}`;
    const hit = cache.get(id);
    if (hit && now() < hit.expires) return hit.value;
    const value = new Promise<AccountSurcharge | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), pendingLimitMs);
      // Asked inside a promise so that a lookup which throws outright is a failure too.
      Promise.resolve().then(() => getAccount(v4Key)).catch(() => null).then((account) => { clearTimeout(timer); resolve(account); });
    });
    const entry = { expires: Number.POSITIVE_INFINITY, value };
    cache.set(id, entry);
    void value.then((account) => { entry.expires = now() + (account ? CACHE_MS : FAILURE_CACHE_MS); });
    return value;
  };
}
