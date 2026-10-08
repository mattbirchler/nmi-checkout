import { createRoutes, serverError, type Deps } from "../src/server/app";
import { createDb, type Db } from "../src/server/db";
import { computeTotals } from "../src/shared/amount";
import { GatewayUnreachable, type Gateway, type GatewayResult } from "../src/server/gateway";
import type { Product } from "../src/shared/products";
import type { Charge, Plan, Subscription } from "../src/shared/portal";
import type { AccountSurcharge, QuoteInput, SurchargeClient, SurchargeQuote } from "../src/server/surcharge";

const approved: GatewayResult = {
  status: "approved", code: "100", text: "SUCCESS",
  transactionId: "1000", customerVaultId: null, subscriptionId: null,
};

export function stubGateway(results: Partial<GatewayResult>[] = []) {
  const calls: Record<string, string>[] = [];
  const queue = [...results];
  const gateway = {
    calls,
    async transact(_key: string, params: Record<string, string>) {
      calls.push(params);
      const result = { ...approved, ...(queue.shift() ?? {}) };
      // An approved change to a subscription shows in what the gateway then reports, as the real one's does.
      const sub = gateway.subscriptions.find((x) => x.id === params.subscription_id);
      if (result.status === "approved" && sub) {
        if (params.recurring === "delete_subscription") gateway.subscriptions = gateway.subscriptions.filter((x) => x !== sub);
        const plan = gateway.plans.find((x) => x.id === params.plan_id);
        if (params.recurring === "update_subscription" && plan) sub.plan = plan;
        if (params.recurring === "update_subscription" && params.ccnumber)
          sub.card = { brand: params.ccnumber.startsWith("5") ? "mastercard" : "visa", last4: params.ccnumber.slice(-4), exp: params.ccexp ?? null };
      }
      return result;
    },
    async checkKey(key: string) { return !key.startsWith("wrong"); },
    products: [
      { sku: "MUG-1", name: "Stoneware mug", unitAmount: 1800, unitTax: 0, currency: "USD", imageUrl: null },
      { sku: "TEE-1", name: "Logo tee", unitAmount: 2450, unitTax: 100, currency: "USD", imageUrl: null },
      { sku: "EUR-1", name: "Euro poster", unitAmount: 900, unitTax: 0, currency: "EUR", imageUrl: null },
    ] as Product[],
    productCalls: 0,
    productsDown: false,
    async listProducts(_key: string) {
      gateway.productCalls++;
      if (gateway.productsDown) throw new GatewayUnreachable("down");
      return gateway.products;
    },
    subscriptions: [] as Subscription[],
    plans: [] as Plan[],
    charges: {} as Record<string, Charge[]>,
    subscriptionsDown: false,
    chargesDown: false,
    async getSubscription(_key: string, id: string) {
      if (gateway.subscriptionsDown) throw new GatewayUnreachable("down");
      return gateway.subscriptions.find((s) => s.id === id) ?? null;
    },
    async listSubscriptions(_key: string) {
      if (gateway.subscriptionsDown) throw new GatewayUnreachable("down");
      return gateway.subscriptions;
    },
    async listPlans(_key: string) {
      if (gateway.subscriptionsDown) throw new GatewayUnreachable("down");
      return gateway.plans;
    },
    async listCharges(_key: string, id: string) {
      if (gateway.chargesDown) throw new GatewayUnreachable("down");
      return gateway.charges[id] ?? [];
    },
    async getVaultCustomer(_key: string, vaultId: string) {
      return vaultId === "vault_ok" ? { brand: "visa", last4: "1111", exp: "1029", bin: "411111" } : null;
    },
  };
  return gateway as Gateway & {
    calls: Record<string, string>[]; products: Product[]; productCalls: number; productsDown: boolean;
    subscriptions: Subscription[]; plans: Plan[]; charges: Record<string, Charge[]>; subscriptionsDown: boolean; chargesDown: boolean;
  };
}

/** Distinctive values, so a test can search a response for a leaked key. */
export const STUB_KEYS = { securityKey: "stub-security-key-9f3", v4Key: "stub-v4-key-7c1", tokenizationKey: "pk_test" };
export const STUB_LIVE_KEYS = { securityKey: "stub-live-security-key-2d8", v4Key: "stub-live-v4-key-5e4", tokenizationKey: "pk_live" };

/**
  An account with surcharging on at 3.00%, where every card may carry 3% of the amount, rounded down.
  Records the key and input of each call. Pass `getAccount` or `quote` to answer differently.
*/
export function stubSurcharge(overrides: Partial<SurchargeClient> = {}) {
  const accountCalls: string[] = [];
  const quoteCalls: { v4Key: string; input: QuoteInput }[] = [];
  const getAccount = overrides.getAccount
    ?? (async (): Promise<AccountSurcharge | null> => ({ enabled: true, percent: 3, displayPercent: "3.00" }));
  const quote = overrides.quote ?? (async (_key: string, input: QuoteInput): Promise<SurchargeQuote> =>
    ({ allowed: true, amount: Math.floor(input.amount * 3 / 100), percent: 3, reason: "merchant_cap", requestId: "req_stub" }));
  const client: SurchargeClient & { accountCalls: string[]; quoteCalls: typeof quoteCalls } = {
    accountCalls, quoteCalls,
    async getAccount(v4Key) { accountCalls.push(v4Key); return getAccount(v4Key); },
    async quote(v4Key, input) { quoteCalls.push({ v4Key, input }); return quote(v4Key, input); },
  };
  return client;
}

export function startTestServer(overrides: Partial<Deps> = {}) {
  const db = createDb(":memory:");
  const gateway = stubGateway();
  const deps: Deps = {
    db, gateway, surcharge: stubSurcharge(),
    keysFor: (mode) => mode === "test" ? STUB_KEYS : null,
    ...overrides,
  };
  const server = Bun.serve({ port: 0, routes: createRoutes(deps), error: serverError });
  return {
    url: server.url.toString().replace(/\/$/, ""),
    db: deps.db,
    calls: (deps.gateway as any).calls as Record<string, string>[],
    gateway: deps.gateway as ReturnType<typeof stubGateway>,
    stop: () => server.stop(true),
  };
}

export const json = (method: string, body: unknown): RequestInit => ({
  method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});

/**
  A pay body as the page sends it: with `expectedTotal`, the total (before any surcharge) a page that had just
  loaded the checkout would show. A body that names its own is left as it is, and so is one for an amount the
  page could not total (the server answers those before it compares).
*/
export function asShown(db: Db, id: string, body: object): object {
  if ("expectedTotal" in body) return body;
  const row = db.getCheckout(id);
  let expectedTotal = 0;
  try {
    if (row) expectedTotal = computeTotals(row.config.charge, (body as { customAmount?: number }).customAmount).total;
  } catch { /* Not an amount the page would show a total for. */ }
  return { ...body, expectedTotal };
}
