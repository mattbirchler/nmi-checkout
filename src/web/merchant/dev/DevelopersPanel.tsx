import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { CheckoutConfig } from "../../../shared/config";
import type { SavedCard } from "../../../shared/public";
import { cardBrandName } from "../../checkout/CardBrand";
import { merchantApi, type ApiResponse } from "../api";
import { TextField } from "../editor/controls";
import type { CheckoutEditor } from "../useCheckoutEditor";
import { CodeBlock, CopyButton, type Flash } from "./CodeBlock";
import type { Language } from "./highlight";
import { changedLines } from "./lineDiff";
import { minimalBody } from "./request";
import { toCurl, toJavaScript, toJson, toPython } from "./snippets";

const icon = { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", "aria-hidden": true } as const;
const stroke = { stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const OpenIcon = () => <svg {...icon}><path d="M9.5 3h3.5v3.5M13 3L7.5 8.5M11.5 9.5v2a1.5 1.5 0 01-1.5 1.5H4.5A1.5 1.5 0 013 11.5V6a1.5 1.5 0 011.5-1.5h2" {...stroke} /></svg>;
const PlayIcon = () => <svg {...icon}><path d="M5.25 3.6v8.8a.5.5 0 00.76.43l7.1-4.4a.5.5 0 000-.86l-7.1-4.4a.5.5 0 00-.76.43z" fill="currentColor" /></svg>;
const CardFoundIcon = () => <svg {...icon}><path d="M3.5 8.5l3 3 6-6.5" {...stroke} strokeWidth={1.75} /></svg>;
const CardMissingIcon = () => <svg {...icon}><circle cx="8" cy="8" r="5.75" {...stroke} /><path d="M5.75 8h4.5" {...stroke} /></svg>;

/* ---------- The saved card behind a vault ID ---------- */

/** How long after the checkout is saved the card is looked up. The lookup reads the saved checkout, not what is typed. */
const LOOKUP_DELAY_MS = 500;
/** How long to wait before each further try of a lookup that got no answer. After the last, the merchant is asked. */
const LOOKUP_RETRY_MS = [3_000, 10_000];

export type SavedCardLookup =
  | { state: "none" | "checking" | "missing" }
  /** The ID has not reached the server, so there is nothing to look up yet: a field needs fixing, or the save is not getting through. */
  | { state: "waiting"; reason: "invalid" | "unsaved" }
  | { state: "failed"; retry: () => void }
  | { state: "found"; card: SavedCard };

/**
 * The card saved under the checkout's Customer Vault ID, looked up once the ID has been saved and typing has
 * paused. An answer for an ID that has since changed is dropped, and a lookup that gets no answer is tried
 * again twice before the merchant is asked to. Only the card comes back: the ID is never sent to the browser
 * by this route, so the preview cannot hold it.
 */
export function useSavedCardLookup(id: string, editor: CheckoutEditor): SavedCardLookup {
  const config = editor.validConfig;
  const vaultId = config?.customer.vaultId ?? null;
  // The gateway account differs by mode, so the same ID is a different question in each.
  const key = config && vaultId ? `${id}\n${config.mode}\n${vaultId}` : null;
  const save = editor.status.state;
  const [answer, setAnswer] = useState<{ key: string; card: SavedCard | null } | null>(null);
  // Lookups for this key that got no answer, one after another.
  const [failures, setFailures] = useState<{ key: string; count: number } | null>(null);
  const answered = key !== null && answer?.key === key;
  const failed = key !== null && failures?.key === key ? failures.count : 0;
  const gaveUp = failed > LOOKUP_RETRY_MS.length;

  useEffect(() => {
    if (!key || save !== "saved" || answered || gaveUp) return;
    let current = true;
    const timer = setTimeout(() => {
      merchantApi.getSavedCard(id).then(
        (card) => { if (current) setAnswer({ key, card }); },
        () => { if (current) setFailures({ key, count: failed + 1 }); },
      );
    }, failed === 0 ? LOOKUP_DELAY_MS : LOOKUP_RETRY_MS[failed - 1]);
    return () => { current = false; clearTimeout(timer); };
  }, [id, key, save, answered, failed, gaveUp]);

  const retry = useCallback(() => setFailures(null), []);

  return useMemo((): SavedCardLookup => {
    if (!key) return { state: "none" };
    if (answered && answer) return answer.card ? { state: "found", card: answer.card } : { state: "missing" };
    if (gaveUp) return { state: "failed", retry };
    // Nothing is looked up until the ID is saved. When the save is held up, a spinner would turn for ever.
    if (save === "invalid") return { state: "waiting", reason: "invalid" };
    if (save === "offline" || save === "error") return { state: "waiting", reason: "unsaved" };
    return { state: "checking" };
  }, [key, answered, answer, gaveUp, retry, save]);
}

/** What the vault ID leads to, in words. Null when there is nothing to say. */
function cardStatusText(lookup: SavedCardLookup, pending: boolean): string | null {
  // What is typed has not been saved, because something in the editor is not valid. Any answer on hand is for the ID before it.
  if (pending || (lookup.state === "waiting" && lookup.reason === "invalid")) return "Fix the highlighted fields to check this ID";
  switch (lookup.state) {
    case "none": return null;
    case "checking": return "Checking for a saved card";
    case "waiting": return "This ID will be checked once your changes have saved";
    case "found": return `${cardBrandName(lookup.card.brand)} ending in ${lookup.card.last4} will be offered`;
    case "missing": return "No saved card found for that ID";
    case "failed": return "Couldn't check that ID";
  }
}

function CardStatus({ lookup, pending }: { lookup: SavedCardLookup; pending: boolean }) {
  const text = cardStatusText(lookup, pending);
  const state = pending ? "waiting" : lookup.state;
  return (
    <>
      {/* Always in the page, so a screen reader hears the line when it arrives. What is seen is the same words. */}
      <p className="visually-hidden" role="status">{text ?? ""}</p>
      {text ? (
        <div className="dev-card" data-state={state}>
          <span className="dev-card-text" aria-hidden="true">
            {state === "checking" ? <span className="dev-spinner" /> : state === "found" ? <CardFoundIcon /> : <CardMissingIcon />}
            {text}
          </span>
          {!pending && lookup.state === "failed"
            ? <button type="button" className="dev-card-retry" onClick={lookup.retry}>Try again</button>
            : null}
        </div>
      ) : null}
    </>
  );
}

/* ---------- The request ---------- */

type Snippet = { key: string; label: string; language: Language; write: (origin: string, body: unknown) => string };
const SNIPPETS: readonly Snippet[] = [
  { key: "curl", label: "curl", language: "shell", write: toCurl },
  { key: "javascript", label: "JavaScript", language: "javascript", write: toJavaScript },
  { key: "python", label: "Python", language: "python", write: toPython },
];

/** How long a changed line stays marked. The stylesheet's merchant-dev-flash runs for the same time. */
const FLASH_MS = 1200;

/** The longest name the schema takes, and what a checkout made by "Run request" has after its name in the list. */
const NAME_MAX = 80;
const API_SUFFIX = " (API)";

/**
 * The start of `text`, at most `max` long by the schema's count (UTF-16 units), ending between two characters
 * as a person sees them: an emoji or a flag is kept whole or left out, never cut in two.
 */
function cutTo(text: string, max: number): string {
  if (text.length <= max) return text;
  const characters = typeof Intl.Segmenter === "function"
    ? Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), (s) => s.segment)
    : Array.from(text);
  let out = "";
  for (const character of characters) {
    if (out.length + character.length > max) break;
    out += character;
  }
  return out;
}

/**
 * What "Run request" posts: the request on screen, with the name marked so the new checkout can be told from
 * the one being edited. A draft that is not valid is sent all the same, whole if it cannot be reduced, so
 * the answer is the API's own.
 */
export function runBody(draft: CheckoutConfig): unknown {
  const base = draft.name.trim();
  // A long name gives up its end to the suffix. An empty one stays empty: that is an error the API should report.
  const name = base ? cutTo(base, NAME_MAX - API_SUFFIX.length).trimEnd() + API_SUFFIX : draft.name;
  try {
    return { ...minimalBody(draft), name };
  } catch {
    return { ...draft, name };
  }
}

type Run =
  | { state: "idle" | "running" | "unreachable" }
  | { state: "done"; response: ApiResponse };

const createdUrl = (response: ApiResponse): string | null => {
  const url = response.status === 201 && typeof response.body === "object" && response.body !== null
    ? (response.body as { url?: unknown }).url : null;
  return typeof url === "string" ? url : null;
};

type Props = {
  editor: CheckoutEditor;
  /** The tab is showing. The panel stays mounted behind the editor, so its language and last response are kept. */
  active: boolean;
  lookup: SavedCardLookup;
};

/**
 * The Developers tab: the one API request that makes the checkout being edited, kept up to date as it is
 * edited, with a button that really sends it.
 */
export function DevelopersPanel({ editor, active, lookup }: Props) {
  // The request describes the last valid configuration, the one the preview shows. The draft may be half typed.
  const config = editor.validConfig!;
  const draft = editor.config!;
  const ids = useId();
  const origin = window.location.origin;

  const [chosen, setChosen] = useState(SNIPPETS[0]!.key);
  const snippet = SNIPPETS.find((s) => s.key === chosen)!;
  const body = useMemo(() => minimalBody(config), [config]);
  const code = useMemo(() => snippet.write(origin, body), [snippet, origin, body]);

  // The request as it was when it was last on screen. Edits made on the Editor tab are marked on coming back.
  const seen = useRef(body);
  const flashes = useRef(0);
  const [flash, setFlash] = useState<Flash | null>(null);
  useEffect(() => {
    if (!active || seen.current === body) return;
    const lines = changedLines(snippet.write(origin, seen.current), code);
    seen.current = body;
    // An edit that leaves the request as it was marks nothing, and leaves a mark that is still fading alone.
    if (lines.length) setFlash({ id: ++flashes.current, lines });
    // Only a change to the request marks lines. Another language rewrites every line and marks none.
  }, [active, body]);
  // The mark is taken off when its fade is over, so nothing stays highlighted, moving or not.
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), FLASH_MS + 80);
    return () => clearTimeout(timer);
  }, [flash]);

  const tabs = useRef<HTMLDivElement>(null);
  function choose(key: string) {
    setChosen(key);
    setFlash(null);
  }
  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    const at = SNIPPETS.indexOf(snippet);
    const to = e.key === "ArrowRight" ? (at + 1) % SNIPPETS.length
      : e.key === "ArrowLeft" ? (at + SNIPPETS.length - 1) % SNIPPETS.length
      : e.key === "Home" ? 0
      : e.key === "End" ? SNIPPETS.length - 1
      : -1;
    if (to < 0) return;
    e.preventDefault();
    choose(SNIPPETS[to]!.key);
    tabs.current?.querySelector<HTMLElement>(`[data-language="${SNIPPETS[to]!.key}"]`)?.focus();
  }

  const typedVaultId = draft.customer.vaultId ?? "";

  const [run, setRun] = useState<Run>({ state: "idle" });
  const running = run.state === "running";
  // Set and cleared outside of rendering, so two presses in one tick cannot both get through.
  const sending = useRef(false);
  async function send() {
    if (sending.current) return;
    sending.current = true;
    setRun({ state: "running" });
    try {
      setRun({ state: "done", response: await merchantApi.runCreate(runBody(draft)) });
    } catch {
      setRun({ state: "unreachable" });
    } finally {
      sending.current = false;
    }
  }
  // The answer arrives under the button, which may be at the foot of the pane. It is brought into view.
  const answer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (run.state !== "done" && run.state !== "unreachable") return;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    answer.current?.scrollIntoView({ block: "nearest", behavior: calm ? "auto" : "smooth" });
  }, [run]);
  const response = run.state === "done" ? run.response : null;
  const url = response ? createdUrl(response) : null;
  const ok = response !== null && response.status >= 200 && response.status < 300;
  const statusLine = response ? `${response.status} ${response.statusText}`.trim() : null;
  const note = !response ? null
    : url ? "This created a new checkout. It appears in your list."
    : response.status === 422 ? "Nothing was created. The response says what to fix."
    : !ok ? "Nothing was created. The server returned an error."
    : null;
  const UNREACHABLE = "The request didn't get an answer. Check your connection and run it again.";

  return (
    <div className="dev">
      <p className="dev-lead">Everything you set in the editor is one API call. This is the request for this checkout.</p>

      {editor.status.state === "invalid"
        ? <p className="dev-stale">The editor has changes that aren't valid yet. The request shows the last valid version.</p>
        : null}

      <CodeBlock
        code={code} language={snippet.language} flash={flash}
        label={`Request in ${snippet.label}`} panelId={`${ids}-code`}
        header={(
          <div className="dev-langs" role="tablist" aria-label="Language" ref={tabs} onKeyDown={onTabKey}>
            {SNIPPETS.map((s) => (
              <button
                key={s.key} type="button" role="tab" className="dev-lang" data-language={s.key}
                aria-selected={s.key === chosen} aria-controls={`${ids}-code`} tabIndex={s.key === chosen ? 0 : -1}
                onClick={() => choose(s.key)}
              >
                {s.label}
              </button>
            ))}
          </div>
        )}
      />

      <section className="dev-section" aria-labelledby={`${ids}-customer`}>
        <h2 className="dev-heading" id={`${ids}-customer`}>Returning customer</h2>
        {/* Spaces around a pasted ID are not part of it. They are taken off what is shown when the field is left. */}
        <div onBlur={() => { if (typedVaultId !== typedVaultId.trim()) editor.update((next) => { next.customer.vaultId = typedVaultId.trim() || null; }); }}>
          <TextField
            label="Customer Vault ID" value={typedVaultId} maxLength={64}
            error={editor.errorFor("customer.vaultId")}
            hint="Pass a customer's vault ID and their saved card is offered at checkout."
            // Empty means there is no returning customer, which the configuration writes as null.
            onChange={(value) => editor.update((next) => { next.customer.vaultId = value.trim() === "" ? null : value; })}
          />
        </div>
        <CardStatus lookup={lookup} pending={typedVaultId.trim() !== (config.customer.vaultId ?? "")} />
      </section>

      <section className="dev-section" aria-labelledby={`${ids}-run`}>
        <h2 className="dev-heading" id={`${ids}-run`}>Run request</h2>
        <p className="dev-text">Send the request to the API now and see the real response.</p>
        {/* Marked as disabled, not disabled: a disabled button drops the keyboard's focus, and the answer comes next. */}
        <button type="button" className="button button-primary dev-run" aria-disabled={running} aria-busy={running || undefined} onClick={send}>
          {running ? <><span className="dev-spinner" aria-hidden="true" />Running</> : <><PlayIcon />Run request</>}
        </button>

        {/* Always in the page, so a screen reader hears the answer when it arrives. */}
        <p className="visually-hidden" role="status">
          {statusLine ? `${statusLine}. ${note ?? ""}` : run.state === "unreachable" ? UNREACHABLE : ""}
        </p>
        {response || run.state === "unreachable" ? (
          <div className="dev-response" ref={answer}>
            {statusLine
              ? <p className="dev-status" data-ok={ok} aria-hidden="true"><span className="dev-status-dot" />{statusLine}</p>
              : <p className="dev-status" aria-hidden="true">{UNREACHABLE}</p>}
            {response ? (
              <CodeBlock
                code={toJson(response.body)} language="json" size="response" label="Response body"
                header={<span className="dev-code-title">Response</span>}
              />
            ) : null}
            {url ? (
              <div className="dev-created">
                <a className="button button-small" href={url} target="_blank" rel="noopener">Open checkout<OpenIcon /></a>
                <CopyButton text={url} label="Copy link" className="button button-small dev-copy-link" />
              </div>
            ) : null}
            {note ? <p className="dev-note">{note}</p> : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}
