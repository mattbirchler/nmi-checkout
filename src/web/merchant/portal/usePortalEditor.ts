import { useCallback, useEffect, useRef, useState } from "react";
import type { FieldError } from "../../../shared/config";
import { parsePortal, type PortalConfig } from "../../../shared/portal";
import { HttpError, merchantApi } from "../api";
import { createSaveQueue, type SaveResult, type SaveStatus } from "../saveQueue";

const SAVE_AFTER_MS = 500;
/** How long to wait before each retry of a save that failed. The last wait repeats. */
const RETRY_MS = [4_000, 8_000, 16_000, 30_000];
export type PortalSaveState = "saved" | "saving" | "invalid" | "failed";
const SHOWN: Record<SaveStatus["state"], PortalSaveState> = {
  saved: "saved", unsaved: "saving", saving: "saving", invalid: "invalid", offline: "failed", error: "failed", gone: "failed",
};

/**
  A portal being edited. Edits show at once and are saved a moment after the last one, the whole settings
  object each time (it is small, and the server merges what it is sent). A draft that does not pass the
  schema is kept on screen and not sent. Saving goes through the checkout editor's queue: one save at a time,
  retried when it fails, and sent at once when the page is hidden or the editor is left.
*/
export function usePortalEditor(id: string) {
  // undefined: loading. null: there is no such portal.
  const [config, setConfig] = useState<PortalConfig | null | undefined>(undefined);
  const [validConfig, setValidConfig] = useState<PortalConfig | null>(null);
  const [localErrors, setLocalErrors] = useState<FieldError[] | null>(null);
  const [status, setStatus] = useState<SaveStatus>({ state: "saved", errors: [] });
  const draft = useRef<PortalConfig | null>(null);
  const queue = useRef<ReturnType<typeof createSaveQueue<PortalConfig>> | null>(null);

  useEffect(() => {
    let current = true;
    draft.current = null;
    setConfig(undefined); setValidConfig(null); setLocalErrors(null); setStatus({ state: "saved", errors: [] });
    merchantApi.getPortal(id).then(
      (p) => { if (!current) return; draft.current = p?.config ?? null; setConfig(p?.config ?? null); setValidConfig(p?.config ?? null); },
      () => { if (current) setConfig(null); },
    );

    const save = async (next: PortalConfig): Promise<SaveResult> => {
      try {
        const r = await merchantApi.patchPortal(id, next);
        return r.ok ? { ok: true } : { ok: false, errors: r.errors };
      } catch (error) {
        // An answer from the server is not a lost connection: a 404 will never succeed, anything else might later.
        if (!(error instanceof HttpError)) return { ok: false, network: true };
        return error.status === 404 ? { ok: false, gone: true } : { ok: false, server: true };
      }
    };
    const q = createSaveQueue<PortalConfig>(save, {
      delayMs: SAVE_AFTER_MS,
      retryMs: RETRY_MS,
      onStatus: (s) => {
        if (!current) return;
        setStatus(s);
        // Deleted somewhere else while it was open here.
        if (s.state === "gone") { draft.current = null; setConfig(null); }
      },
    });
    queue.current = q;

    const flush = () => { void q.flush(); };
    const onVisibility = () => { if (document.visibilityState === "hidden") flush(); };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);
    window.addEventListener("online", flush);

    return () => {
      current = false;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("online", flush);
      queue.current = null;
      // Leaving the editor: whatever is waiting is sent now, and the queue is let go once it has gone out.
      void q.flush().finally(() => q.dispose());
    };
  }, [id]);

  const update = useCallback((mutator: (draft: PortalConfig) => void) => {
    if (!draft.current) return;
    const next = structuredClone(draft.current);
    mutator(next);
    draft.current = next;
    setConfig(next);
    const parsed = parsePortal(next);
    if (!parsed.ok) { setLocalErrors(parsed.errors); return; }
    setLocalErrors(null); setValidConfig(parsed.config);
    queue.current?.push(parsed.config);
  }, []);

  const errors = localErrors ?? status.errors;
  return {
    loading: config === undefined, notFound: config === null,
    config: config ?? null, validConfig, update,
    saving: (localErrors ? "invalid" : SHOWN[status.state]) as PortalSaveState,
    errorFor: (path: string): string | undefined => errors.find((e) => e.field === path)?.message,
  };
}
export type PortalEditor = ReturnType<typeof usePortalEditor>;
