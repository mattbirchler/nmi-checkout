import type { Product } from "../shared/products";
import type { Gateway } from "./gateway";

const FRESH_MS = 60_000;

/**
  Remembers an account's Product Manager list for a minute, so a checkout page with linked items does not cost a
  gateway call each time it loads. An entry belongs to a scope (a workspace, a mode and its key). Simultaneous
  callers share one request. When the gateway cannot be asked, the last list it gave is used however old it is:
  yesterday's prices are closer to right than none. With no list ever read the answer is null, and the checkout
  falls back on the copy each item was saved with. Nothing here is logged. The clock is a parameter so tests can set it.
*/
export function cachedProducts(listProducts: Gateway["listProducts"], now: () => number = Date.now) {
  const cache = new Map<string, { at: number; value: Product[] | null; pending: Promise<Product[] | null> | null }>();

  return function lookup(scope: string, securityKey: string): Promise<Product[] | null> {
    const hit = cache.get(scope);
    if (hit?.pending) return hit.pending;
    if (hit?.value && now() - hit.at < FRESH_MS) return Promise.resolve(hit.value);
    const entry = hit ?? { at: 0, value: null, pending: null };
    cache.set(scope, entry);
    entry.pending = Promise.resolve().then(() => listProducts(securityKey)).then(
      (value) => { entry.value = value; entry.at = now(); return value; },
      () => entry.value,
    ).finally(() => { entry.pending = null; });
    return entry.pending;
  };
}
export type ProductLookup = ReturnType<typeof cachedProducts>;
