import { createRoutes, type Deps } from "../src/server/app";
import { createDb } from "../src/server/db";
import type { Gateway, GatewayResult } from "../src/server/gateway";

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
      return { ...approved, ...(queue.shift() ?? {}) };
    },
    async getVaultCustomer(_key: string, vaultId: string) {
      return vaultId === "vault_ok" ? { brand: "visa", last4: "1111", exp: "1029", bin: "411111" } : null;
    },
  };
  return gateway as Gateway & { calls: Record<string, string>[] };
}

/** Distinctive values, so a test can search a response for a leaked key. */
export const STUB_KEYS = { securityKey: "stub-security-key-9f3", v4Key: "stub-v4-key-7c1", tokenizationKey: "pk_test" };

export function startTestServer(overrides: Partial<Deps> = {}) {
  const db = createDb(":memory:");
  const gateway = stubGateway();
  const deps: Deps = {
    db, gateway,
    keysFor: (mode) => mode === "test" ? STUB_KEYS : null,
    ...overrides,
  };
  const server = Bun.serve({ port: 0, routes: createRoutes(deps) });
  return {
    url: server.url.toString().replace(/\/$/, ""),
    db: deps.db,
    calls: (deps.gateway as any).calls as Record<string, string>[],
    stop: () => server.stop(true),
  };
}

export const json = (method: string, body: unknown): RequestInit => ({
  method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});
