import { useCallback, useEffect, useRef, useState } from "react";
import type { FieldError } from "../../../shared/config";
import { parsePortal, type PortalConfig } from "../../../shared/portal";
import { merchantApi } from "../api";

const SAVE_AFTER_MS = 500;
export type PortalSaveState = "saved" | "saving" | "invalid" | "failed";

/**
  A portal being edited. Edits show at once and are saved a moment after the last one, the whole settings
  object each time (it is small, and the server merges what it is sent). A draft that does not pass the
  schema is kept on screen and not sent.
*/
export function usePortalEditor(id: string) {
  // undefined: loading. null: there is no such portal.
  const [config, setConfig] = useState<PortalConfig | null | undefined>(undefined);
  const [validConfig, setValidConfig] = useState<PortalConfig | null>(null);
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [saving, setSaving] = useState<PortalSaveState>("saved");
  const draft = useRef<PortalConfig | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** Counts saves, so an answer to an older one never overwrites the state of a newer one. */
  const sent = useRef(0);

  useEffect(() => {
    let current = true;
    merchantApi.getPortal(id).then(
      (p) => { if (!current) return; draft.current = p?.config ?? null; setConfig(p?.config ?? null); setValidConfig(p?.config ?? null); },
      () => { if (current) setConfig(null); },
    );
    return () => { current = false; clearTimeout(timer.current); };
  }, [id]);

  const save = useCallback(async () => {
    const body = draft.current;
    if (!body) return;
    const mine = ++sent.current;
    const r = await merchantApi.patchPortal(id, body).catch(() => null);
    if (mine !== sent.current) return;
    if (!r) setSaving("failed");
    else if (!r.ok) { setErrors(r.errors); setSaving("invalid"); }
    else setSaving("saved");
  }, [id]);

  const update = useCallback((mutator: (draft: PortalConfig) => void) => {
    if (!draft.current) return;
    const next = structuredClone(draft.current);
    mutator(next);
    draft.current = next;
    setConfig(next);
    clearTimeout(timer.current);
    const parsed = parsePortal(next);
    if (!parsed.ok) { setErrors(parsed.errors); setSaving("invalid"); return; }
    setErrors([]); setValidConfig(parsed.config); setSaving("saving");
    timer.current = setTimeout(save, SAVE_AFTER_MS);
  }, [save]);

  return {
    loading: config === undefined, notFound: config === null,
    config: config ?? null, validConfig, update, saving,
    errorFor: (path: string): string | undefined => errors.find((e) => e.field === path)?.message,
  };
}
export type PortalEditor = ReturnType<typeof usePortalEditor>;
