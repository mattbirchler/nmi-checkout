/** The part of sessionStorage this needs, so a test can pass its own. */
export type AttemptStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Keeps one payment attempt id per checkout across reloads, so paying again after a reload sends the
 * same id and the server replays its earlier answer instead of charging twice. Storage that is missing
 * or blocked leaves an id that lives in memory only.
 */
/**
 * A random UUID. `crypto.randomUUID` exists only in a secure context, and a checkout opened on a phone at the
 * computer's network address (plain http) is not one, so there the id is built from `crypto.getRandomValues`,
 * which every page has.
 */
export function newAttemptId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  // Version 4, variant 1: the two fields a UUID fixes.
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function attemptStore(checkoutId: string, storage: AttemptStorage | null, newId: () => string = newAttemptId) {
  const key = `nmi-checkout:attempt:${checkoutId}`;
  const read = (): string | null => {
    try { const v = storage?.getItem(key) ?? null; return v !== null && UUID.test(v) ? v : null; } catch { return null; }
  };
  const write = (id: string) => { try { storage?.setItem(key, id); } catch { /* memory only */ } };

  let current = read();
  if (current === null) { current = newId(); write(current); }

  return {
    get: (): string => current!,
    /** Start a new attempt: the last one finished without a charge. */
    renew(): string { current = newId(); write(current); return current; },
    /** The attempt was paid: the next load of this checkout starts fresh. */
    clear(): void { try { storage?.removeItem(key); } catch { /* memory only */ } },
  };
}

/** sessionStorage, or null where the browser refuses access to it. */
export function sessionAttemptStorage(): AttemptStorage | null {
  try { return window.sessionStorage; } catch { return null; }
}
