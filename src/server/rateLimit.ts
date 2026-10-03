/*
  A sliding-window limit kept in memory: at most `limit` allowed calls per key in any `windowMs`. It is here so a
  checkout link cannot be used to run the merchant's gateway keys without end. One process, no persistence: a
  restart forgets every count, which is fine for a limit measured in a minute.
*/

export type RateLimiter = {
  /** Whether this call is within the limit. An allowed call is counted, a refused one is not. */
  allow(key: string): boolean;
  /** How many keys are held, for tests. */
  size(): number;
};

/** More keys than this are never held, so a flood of new keys cannot grow the map without bound. */
const MAX_KEYS = 10_000;

export function createRateLimiter(opts: { limit: number; windowMs: number; now?: () => number; maxKeys?: number }): RateLimiter {
  const { limit, windowMs, now = Date.now, maxKeys = MAX_KEYS } = opts;
  /** The times of the allowed calls still inside the window, oldest first. */
  const calls = new Map<string, number[]>();
  let swept = now();

  /** Drops every key with no call left in the window. Run at most once per window, so its cost is spread thin. */
  function sweep(at: number) {
    swept = at;
    for (const [key, times] of calls) if (times.length === 0 || times[times.length - 1]! <= at - windowMs) calls.delete(key);
  }

  return {
    allow(key) {
      const at = now();
      if (at - swept >= windowMs) sweep(at);
      const held = calls.get(key);
      const recent = (held ?? []).filter((t) => t > at - windowMs);
      if (recent.length >= limit) { calls.set(key, recent); return false; }
      // A key that is being counted is never dropped to make room: that would hand it a fresh allowance. When
      // the map is full of keys still inside their window, a new key is refused until some of them lapse.
      if (!held && calls.size >= maxKeys) {
        sweep(at);
        if (calls.size >= maxKeys) return false;
      }
      recent.push(at);
      calls.set(key, recent);
      return true;
    },
    size: () => calls.size,
  };
}
