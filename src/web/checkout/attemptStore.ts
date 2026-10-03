/** The part of sessionStorage this needs, so a test can pass its own. */
export type AttemptStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Keeps one payment attempt id per checkout across reloads, so paying again after a reload sends the
 * same id and the server replays its earlier answer instead of charging twice. Storage that is missing
 * or blocked leaves an id that lives in memory only.
 */
export function attemptStore(checkoutId: string, storage: AttemptStorage | null, newId: () => string = () => crypto.randomUUID()) {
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
