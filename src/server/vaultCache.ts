import type { Gateway, VaultCustomer } from "./gateway";

const CACHE_MS = 60_000;

/**
  Remembers a Customer Vault lookup for a minute, so loading a checkout page does not cost a gateway call each
  time. An entry belongs to a scope (a workspace and mode) and a vault id and holds the gateway's answer, including "no such customer".
  It lives in memory only and nothing here is logged. Simultaneous callers share one request. A lookup that
  fails is not remembered: it rejects for whoever was waiting, and the next caller asks again. The clock is a
  parameter so tests can set it.
*/
export function cachedVaultLookup(getVaultCustomer: Gateway["getVaultCustomer"], now: () => number = Date.now) {
  const cache = new Map<string, { expires: number; value: Promise<VaultCustomer | null> }>();

  function lookup(scope: string, securityKey: string, vaultId: string): Promise<VaultCustomer | null> {
    const id = `${scope}:${vaultId}`;
    const at = now();
    const hit = cache.get(id);
    if (hit && at < hit.expires) return hit.value;
    // Entries past their minute go whenever a new one is made, so the map holds only cards in recent use.
    for (const [key, entry] of cache) if (at >= entry.expires) cache.delete(key);
    // Asked inside a promise so that a lookup which throws outright is a rejection too.
    const value = Promise.resolve().then(() => getVaultCustomer(securityKey, vaultId));
    const entry = { expires: Number.POSITIVE_INFINITY, value };
    cache.set(id, entry);
    value.then(
      () => { entry.expires = now() + CACHE_MS; },
      () => { if (cache.get(id) === entry) cache.delete(id); },
    );
    return value;
  }
  /** How many entries are held, for tests. */
  lookup.size = () => cache.size;
  return lookup;
}
export type VaultLookup = ReturnType<typeof cachedVaultLookup>;
