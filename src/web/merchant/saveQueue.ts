import type { CheckoutConfig, FieldError } from "../../shared/config";

export type SaveResult =
  | { ok: true }
  /** The server refused the config (422). */
  | { ok: false; errors: FieldError[] }
  /** The request never got an answer. */
  | { ok: false; network: true }
  /** The checkout no longer exists (404). Nothing sent after this can succeed. */
  | { ok: false; gone: true }
  /** The server answered with some other failure. */
  | { ok: false; server: true };

export type SaveStatus = {
  state: "saved" | "saving" | "unsaved" | "invalid" | "offline" | "error" | "gone";
  errors: FieldError[];
};

type Timers = { set: (run: () => void, ms: number) => unknown; clear: (handle: any) => void };

type Options = {
  /** How long to wait after the last push before saving. */
  delayMs: number;
  onStatus: (status: SaveStatus) => void;
  /**
   * After a network or server failure, how long to wait before each retry in turn. The last wait repeats, and a
   * save that gets through starts the list over. Without it, the next push or flush retries.
   */
  retryMs?: readonly number[];
  /** The clock. Tests pass their own. */
  timers?: Timers;
};

const NETWORK: SaveResult = { ok: false, network: true };

/**
 * Saves the latest configuration a little after the merchant stops editing. Only the newest config is ever
 * waiting, and one save runs at a time: a config pushed during a save goes out as soon as that save answers.
 */
export function createSaveQueue(save: (config: CheckoutConfig) => Promise<SaveResult>, opts: Options) {
  // Wrapped, not passed bare: a browser's clearTimeout throws when it is called as a method of another object.
  const timers: Timers = opts.timers ?? { set: (run, ms) => setTimeout(run, ms), clear: (handle) => clearTimeout(handle) };
  let waiting: CheckoutConfig | null = null;
  let timer: unknown = null;
  let inFlight: Promise<void> | null = null;
  let disposed = false;
  // Set once the checkout turns out to be gone. Nothing is sent after that.
  let stopped = false;
  // Failed saves in a row, which decides how long the next retry waits.
  let failures = 0;

  const report = (state: SaveStatus["state"], errors: FieldError[] = []) => {
    if (!disposed) opts.onStatus({ state, errors });
  };

  const cancelTimer = () => {
    if (timer !== null) timers.clear(timer);
    timer = null;
  };

  const startAfter = (ms: number, quiet: boolean) => {
    cancelTimer();
    timer = timers.set(() => { timer = null; start(quiet); }, ms);
  };

  /** A save that throws is a save that never arrived. */
  const attempt = (config: CheckoutConfig): Promise<SaveResult> => {
    try { return save(config).catch(() => NETWORK); } catch { return Promise.resolve(NETWORK); }
  };

  /** Sends the waiting config, unless a save is already running. A quiet start leaves the status as it is. */
  function start(quiet: boolean) {
    if (disposed || stopped || inFlight || waiting === null) return;
    const config = waiting;
    waiting = null;
    if (!quiet) report("saving");

    inFlight = attempt(config).then((result) => {
      inFlight = null;
      if (disposed) return;
      if (!result.ok && "gone" in result) {
        stopped = true;
        waiting = null;
        cancelTimer();
        report("gone");
      } else if (!result.ok && ("network" in result || "server" in result)) {
        // Nothing newer was pushed meanwhile, so this config is still the one to send.
        waiting ??= config;
        report("network" in result ? "offline" : "error");
        const waits = opts.retryMs;
        if (waits?.length) startAfter(waits[Math.min(failures, waits.length - 1)]!, true);
        failures++;
      } else if (waiting !== null) {
        // Something was pushed during the save. The status is already "saving" and stays there.
        failures = 0;
        start(true);
      } else {
        failures = 0;
        if (result.ok) report("saved");
        else report("invalid", result.errors);
      }
    });
  }

  return {
    push(config: CheckoutConfig) {
      if (disposed || stopped) return;
      waiting = config;
      if (inFlight) return;
      report("unsaved");
      startAfter(opts.delayMs, false);
    },

    /** Saves anything waiting now, and resolves once no save is running. */
    async flush() {
      if (disposed || stopped) return;
      cancelTimer();
      start(false);
      while (inFlight) await inFlight;
    },

    dispose() {
      disposed = true;
      cancelTimer();
      waiting = null;
    },
  };
}
