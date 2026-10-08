import { useCallback, useEffect, useRef, useState } from "react";
import { settlePortal } from "./settlePortal";
import { parseConfig, type CheckoutConfig, type FieldError } from "../../shared/config";
import { BuilderLocalOnly, HttpError, KeysRequired, merchantApi, type Account } from "./api";
import { createSaveQueue, type SaveResult, type SaveStatus } from "./saveQueue";
import { refreshAccount, useAccount } from "./accountStore";
import { accountAnswerFor, settleSurcharge, type SurchargeAccount } from "./surchargeToggle";

const SAVE_DELAY_MS = 400;
/** How long to wait before each retry of a save that failed. The last wait repeats. */
const RETRY_MS = [4_000, 8_000, 16_000, 30_000];
/** A change is on this device only. Leaving now could lose it. */
const AT_RISK: ReadonlySet<SaveStatus["state"]> = new Set(["unsaved", "saving", "offline", "error"]);
const SAVED: SaveStatus = { state: "saved", errors: [] };

type Loaded = { url: string };

/**
 * The checkout being edited. What is on screen is the source of truth: every change is applied here first
 * and then saved in the background, and a save's answer never replaces what the merchant has typed.
 */
export function useCheckoutEditor(id: string) {
  // undefined: loading. null: there is no such checkout. "failed": it could not be loaded.
  // "local-only": the server answers the builder only on its own machine, and this is another one.
  const [loaded, setLoaded] = useState<Loaded | null | "failed" | "local-only" | undefined>(undefined);
  const [config, setConfig] = useState<CheckoutConfig | null>(null);
  // The last config that passed validation: what is saved (or about to be) and what the preview shows.
  const [validConfig, setValidConfig] = useState<CheckoutConfig | null>(null);
  const [queueStatus, setQueueStatus] = useState<SaveStatus>(SAVED);
  // Set while the draft fails validation here. It is not sent, so the queue's own status says nothing about it.
  const [localErrors, setLocalErrors] = useState<FieldError[] | null>(null);
  // Without an answer the builder treats live as unavailable, which is the safe side.
  const account: Account | null = useAccount() ?? null;
  // What an account last said about surcharging, with the mode it was asked for. The answer is null when none came.
  const [surchargeAnswer, setSurchargeAnswer] = useState<{ mode: CheckoutConfig["mode"]; answer: SurchargeAccount | null } | null>(null);
  const [surchargeAsked, setSurchargeAsked] = useState(0);
  // Surcharging was on and the last edit, made somewhere else (to Test, to a subscription), turned it off.
  const [surchargeTurnedOff, setSurchargeTurnedOff] = useState(false);

  // Read by update(), so two updates in one tick build on each other without waiting for a render.
  const draft = useRef<CheckoutConfig | null>(null);
  const queue = useRef<ReturnType<typeof createSaveQueue> | null>(null);
  // Set when a save finds the checkout deleted. Read by update(), which then changes nothing.
  const gone = useRef(false);
  // The save state as of this instant, for a caller that has just awaited flush() and cannot wait for a render.
  const latest = useRef<{ queue: SaveStatus["state"]; invalid: boolean }>({ queue: "saved", invalid: false });

  useEffect(() => {
    let current = true;
    // Another checkout in the same editor starts clean: nothing of the last one is shown while this one loads.
    draft.current = null;
    setLoaded(undefined);
    setConfig(null);
    setValidConfig(null);
    setLocalErrors(null);
    setSurchargeTurnedOff(false);
    merchantApi.getCheckout(id).then(
      (view) => {
        if (!current) return;
        if (view) {
          draft.current = view.config;
          setConfig(view.config);
          setValidConfig(view.config);
        }
        setLoaded(view ? { url: view.url } : null);
      },
      (error) => {
        // This browser's workspace is gone: the account says so, and the keys screen takes the builder's place.
        if (error instanceof KeysRequired) void refreshAccount();
        if (current) setLoaded(error instanceof BuilderLocalOnly ? "local-only" : "failed");
      },
    );
    refreshAccount();
    return () => { current = false; };
  }, [id]);

  // Test and Live are two accounts, so the question is asked again when the checkout changes mode.
  const mode = config?.mode;
  useEffect(() => {
    if (!mode) return;
    let current = true;
    setSurchargeAnswer(null);
    merchantApi.getSurchargeAccount(mode).then(
      (answer) => { if (current) setSurchargeAnswer({ mode, answer }); },
      () => { if (current) setSurchargeAnswer({ mode, answer: null }); },
    );
    return () => { current = false; };
  }, [mode, surchargeAsked]);

  useEffect(() => {
    let mounted = true;
    // What the last checkout's saves came to says nothing about this one.
    gone.current = false;
    latest.current = { queue: "saved", invalid: false };
    setQueueStatus(SAVED);
    const save = async (next: CheckoutConfig): Promise<SaveResult> => {
      try {
        const result = await merchantApi.patchCheckout(id, next);
        return result.ok ? { ok: true } : { ok: false, errors: result.errors };
      } catch (error) {
        // An answer from the server is not a lost connection: a 404 will never succeed, anything else might later.
        if (!(error instanceof HttpError)) return { ok: false, network: true };
        return error.status === 404 ? { ok: false, gone: true } : { ok: false, server: true };
      }
    };
    const q = createSaveQueue(save, {
      delayMs: SAVE_DELAY_MS,
      retryMs: RETRY_MS,
      onStatus: (s) => {
        if (s.state === "gone") gone.current = true;
        latest.current.queue = s.state;
        if (mounted) setQueueStatus(s);
      },
    });
    queue.current = q;

    const flush = () => { void q.flush(); };
    const onVisibility = () => { if (document.visibilityState === "hidden") flush(); };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);
    window.addEventListener("online", flush);

    return () => {
      mounted = false;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("online", flush);
      queue.current = null;
      // Leaving the builder: whatever is waiting is sent now, and the queue is let go once it has gone out.
      void q.flush().finally(() => q.dispose());
    };
  }, [id]);

  const update = useCallback((mutator: (draft: CheckoutConfig) => void) => {
    if (!draft.current || gone.current) return;
    const next = structuredClone(draft.current);
    mutator(next);
    settlePortal(draft.current, next);
    // Whatever the edit was, it never leaves surcharging on where the checkout could not then be saved.
    // Said until the next edit, which has then been made knowing it.
    setSurchargeTurnedOff(settleSurcharge(next));
    draft.current = next;
    setConfig(next);

    const parsed = parseConfig(next);
    latest.current.invalid = !parsed.ok;
    if (parsed.ok) {
      setLocalErrors(null);
      setValidConfig(parsed.config);
      queue.current?.push(parsed.config);
    } else {
      // A half-typed value. The last valid config stays saved and stays in the preview.
      setLocalErrors(parsed.errors);
    }
  }, []);

  const retrySurchargeAccount = useCallback(() => setSurchargeAsked((n) => n + 1), []);

  const flush = useCallback(async (): Promise<SaveStatus["state"]> => {
    await queue.current?.flush();
    const { queue: state, invalid } = latest.current;
    return invalid && state !== "gone" ? "invalid" : state;
  }, []);

  // A deleted checkout outranks a half-typed value: there is nothing left to fix.
  const status: SaveStatus = localErrors && queueStatus.state !== "gone" ? { state: "invalid", errors: localErrors } : queueStatus;

  // While a change has not reached the server, the browser asks before the page is closed or reloaded.
  const atRisk = AT_RISK.has(status.state);
  useEffect(() => {
    if (!atRisk) return;
    const warn = (event: BeforeUnloadEvent) => {
      void queue.current?.flush();
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [atRisk]);

  const errorFor = (path: string): string | undefined =>
    status.state === "invalid" ? status.errors.find((e) => e.field === path)?.message : undefined;

  return {
    loading: loaded === undefined,
    notFound: loaded === null,
    loadFailed: loaded === "failed",
    localOnly: loaded === "local-only",
    /** What the editor shows, including values that are not valid yet. Null until loaded. */
    config,
    /** The last valid config, for the preview. */
    validConfig,
    /** The customer's link to this checkout. */
    url: typeof loaded === "object" && loaded !== null ? loaded.url : null,
    update,
    status,
    errorFor,
    account,
    /**
     * What the account behind the checkout's mode says about surcharging. undefined: being asked. null: no answer.
     * The answer held is used only when it is about this mode, so the other account's never shows for a render.
     */
    surchargeAccount: mode ? accountAnswerFor(mode, surchargeAnswer) : undefined,
    /** Asks for the account's surcharge settings again, after a lookup that got no answer. */
    retrySurchargeAccount,
    surchargeTurnedOff,
    /** Saves anything waiting now, and resolves with the save state once nothing is on its way. */
    flush,
  };
}

export type CheckoutEditor = ReturnType<typeof useCheckoutEditor>;
