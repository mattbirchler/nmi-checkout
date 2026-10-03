import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import type { CheckoutConfig } from "../../shared/config";
import { useGoogleFont } from "../checkout/useGoogleFont";
import { followLink, navigate } from "../navigate";
import type { Account } from "./api";
import { describeCharge } from "./describe";
import { Dialog } from "./Dialog";
import { BrandingSection, describeBranding } from "./editor/BrandingSection";
import { ChargeSection } from "./editor/ChargeSection";
import { ContentSection, describeContent } from "./editor/ContentSection";
import { Segmented, type Option } from "./editor/controls";
import { describeFields, FieldsSection } from "./editor/FieldsSection";
import { describePayment, PaymentSection } from "./editor/PaymentSection";
import { Section } from "./editor/Section";
import { MerchantShell } from "./MerchantShell";
import { Preview, type PreviewDevice } from "./Preview";
import type { SaveStatus } from "./saveQueue";
import { unsavedOnLeave } from "./saveState";
import { useCheckoutEditor, type CheckoutEditor } from "./useCheckoutEditor";

const icon = { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", "aria-hidden": true } as const;
const stroke = { stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const BackIcon = () => <svg {...icon}><path d="M9.75 3.5L5.25 8l4.5 4.5" {...stroke} /></svg>;
const DesktopIcon = () => <svg {...icon}><rect x="1.75" y="2.75" width="12.5" height="8.5" rx="1.5" {...stroke} /><path d="M5.75 13.75h4.5" {...stroke} /></svg>;
const PhoneIcon = () => <svg {...icon}><rect x="4.25" y="1.75" width="7.5" height="12.5" rx="1.75" {...stroke} /><path d="M7.25 12h1.5" {...stroke} /></svg>;
const OpenIcon = () => <svg {...icon}><path d="M9.5 3h3.5v3.5M13 3L7.5 8.5M11.5 9.5v2a1.5 1.5 0 01-1.5 1.5H4.5A1.5 1.5 0 013 11.5V6a1.5 1.5 0 011.5-1.5h2" {...stroke} /></svg>;

/* ---------- Top bar pieces ---------- */

const SAVE_TEXT: Record<SaveStatus["state"], string> = {
  saved: "Saved",
  saving: "Saving",
  unsaved: "Unsaved changes",
  invalid: "Fix the highlighted fields",
  offline: "Offline, will retry",
  error: "Couldn't save. Retrying",
  gone: "This checkout was deleted",
};

/** There is no save button. This says where the merchant's changes are. */
function SaveState({ state }: { state: SaveStatus["state"] }) {
  return (
    <p className="save-state" role="status" data-state={state}>
      <span className="save-state-mark" aria-hidden="true">
        {state === "saved" ? <svg {...icon}><path d="M3.75 8.5l2.75 2.75 5.75-6" {...stroke} /></svg> : null}
      </span>
      {SAVE_TEXT[state]}
      {state === "gone" ? <a className="save-state-link" href="/" onClick={followLink}>Back to checkouts</a> : null}
    </p>
  );
}

const MODES: Option<CheckoutConfig["mode"]>[] = [{ value: "test", label: "Test" }, { value: "live", label: "Live" }];
const DEVICES: Option<PreviewDevice>[] = [
  { value: "desktop", label: "Desktop preview", icon: <DesktopIcon /> },
  { value: "phone", label: "Phone preview", icon: <PhoneIcon /> },
];

/** Test or Live. Live is refused, with the reason, on an account that has no live keys. */
function ModeSwitch({ mode, account, onChange }: {
  mode: CheckoutConfig["mode"]; account: Account | null; onChange: (mode: CheckoutConfig["mode"]) => void;
}) {
  const [refused, setRefused] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!refused) return;
    const onPointerDown = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setRefused(false); };
    const onKeyDown = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") setRefused(false); };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [refused]);

  function choose(next: CheckoutConfig["mode"]) {
    if (next === "live" && !account?.modes.live) {
      setRefused(true);
      return;
    }
    setRefused(false);
    if (next !== mode) onChange(next);
  }

  return (
    <div className="mode" ref={root}>
      {mode === "live" ? <p className="mode-note">Live: real cards will be charged</p> : null}
      <Segmented label="Mode" value={mode} options={MODES} onChange={choose} />
      {refused ? (
        <div className="popover mode-popover" role="alert">
          {account ? (
            <>
              <p className="mode-popover-title">Live payments are not set up yet.</p>
              <p>This account has no live keys, so this checkout can only take test payments. To go live, add <code>LIVE_API</code>, <code>LIVE_V4</code> and <code>LIVE_PUBLIC</code> to <code>.env</code> and restart.</p>
            </>
          ) : (
            <>
              <p className="mode-popover-title">Live keys could not be checked.</p>
              <p>Reload the page and try again.</p>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** The checkout's name, edited in place. It looks like a title until it is hovered or focused. */
function NameField({ editor, readOnly }: { editor: CheckoutEditor; readOnly: boolean }) {
  const config = editor.config!;
  const error = editor.errorFor("name");
  const errorId = useId();
  return (
    <>
      {/* The hidden copy of the text in data-value gives the field its width, so it is as wide as the name. */}
      <label className="name-field" data-value={config.name || " "}>
        <span className="visually-hidden">Checkout name</span>
        <input
          type="text" value={config.name} maxLength={80} spellCheck={false} autoComplete="off" readOnly={readOnly}
          aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined}
          onChange={(e) => editor.update((draft) => { draft.name = e.target.value; })}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur(); }}
          // A name left empty goes back to the last one that was saved.
          onBlur={() => {
            if (error && editor.validConfig) {
              const { name } = editor.validConfig;
              editor.update((draft) => { draft.name = name; });
            }
          }}
        />
      </label>
      {/* The only way to get a name wrong is to leave it empty, and the validator's own wording for that is not for people. */}
      {error ? <p className="name-error" id={errorId}>{config.name.trim() ? error : "Enter a name"}</p> : null}
    </>
  );
}

/* ---------- Editor pane ---------- */

const SECTIONS: { id: string; title: string; summary: (config: CheckoutConfig) => string }[] = [
  { id: "charge", title: "What you're charging", summary: (c) => describeCharge(c.charge) },
  { id: "fields", title: "What you collect", summary: (c) => describeFields(c.fields) },
  { id: "content", title: "Content", summary: (c) => describeContent(c.content) },
  { id: "branding", title: "Branding", summary: (c) => describeBranding(c.branding) },
  { id: "payment", title: "Payment options", summary: describePayment },
];

/** The settings inside a section. */
function SectionBody({ id, editor }: { id: string; editor: CheckoutEditor }) {
  if (id === "charge") return <ChargeSection editor={editor} />;
  if (id === "fields") return <FieldsSection editor={editor} />;
  if (id === "content") return <ContentSection editor={editor} />;
  if (id === "branding") return <BrandingSection editor={editor} />;
  return <PaymentSection editor={editor} />;
}

/** How long a section takes to open. The stylesheet's transition on .panel-reveal uses the same figure. */
const SECTION_OPEN_MS = 220;

const TABS = [{ key: "editor", label: "Editor" }, { key: "developers", label: "Developers" }] as const;
type TabKey = (typeof TABS)[number]["key"];

function EditorPane({ editor }: { editor: CheckoutEditor }) {
  // The headers describe the checkout as it is saved. A half-typed value is not a charge that can be described.
  const config = editor.validConfig!;
  const [tab, setTab] = useState<TabKey>("editor");
  const [openSection, setOpenSection] = useState(SECTIONS[0]!.id);
  const ids = useId();
  const tabs = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);

  // A tall section closing above the one just opened can leave its header cut off at the top of the pane.
  // Once the sections have finished changing size, the open one's header is brought back into view.
  useEffect(() => {
    const timer = setTimeout(() => {
      const pane = scroller.current;
      const head = pane?.querySelector(".panel[data-open] .panel-head");
      if (!pane || !head) return;
      // Only this pane is scrolled. scrollIntoView would also move anything around it that can scroll.
      const hidden = pane.getBoundingClientRect().top - head.getBoundingClientRect().top;
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (hidden > 0) pane.scrollBy({ top: -hidden, behavior: calm ? "auto" : "smooth" });
    }, SECTION_OPEN_MS + 20);
    return () => clearTimeout(timer);
  }, [openSection]);

  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const next: TabKey = tab === "editor" ? "developers" : "editor";
    setTab(next);
    tabs.current?.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus();
  }

  return (
    <aside className="editor" aria-label="Checkout settings">
      <div className="editor-tabs" role="tablist" aria-label="Builder" ref={tabs} onKeyDown={onTabKey}>
        {TABS.map((t) => (
          <button
            key={t.key} type="button" role="tab" className="editor-tab" data-tab={t.key}
            id={`${ids}-tab-${t.key}`} aria-controls={`${ids}-panel`}
            aria-selected={tab === t.key} tabIndex={tab === t.key ? 0 : -1}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="editor-scroll" role="tabpanel" id={`${ids}-panel`} aria-labelledby={`${ids}-tab-${tab}`} ref={scroller}>
        {tab === "editor" ? (
          SECTIONS.map((s) => (
            <Section
              key={s.id} title={s.title} summary={s.summary(config)}
              open={openSection === s.id} onToggle={() => setOpenSection(s.id)}
            >
              <SectionBody id={s.id} editor={editor} />
            </Section>
          ))
        ) : (
          <div className="editor-soon">
            <p className="editor-soon-title">Coming next</p>
            <p>Create and update checkouts from your own code.</p>
          </div>
        )}
      </div>
    </aside>
  );
}

/* ---------- Leaving ---------- */

/** How long a link out of the builder waits for a save that is on its way before asking. */
const LEAVE_WAIT_MS = 3000;

/**
 * Links out of the builder go through here. Whatever is waiting is saved first; if it still has not been
 * saved, the merchant is asked before the page (and the change with it) is left behind.
 */
function useLeaveGuard(editor: CheckoutEditor) {
  // Where the merchant was going, and why the last change is not saved, while they are being asked.
  const [asking, setAsking] = useState<{ path: string; state: SaveStatus["state"] } | null>(null);
  const ids = useId();

  async function follow(event: MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const path = event.currentTarget.pathname + event.currentTarget.search;
    const slow = new Promise<SaveStatus["state"]>((resolve) => setTimeout(() => resolve("saving"), LEAVE_WAIT_MS));
    const state = await Promise.race([editor.flush(), slow]);
    if (unsavedOnLeave(state)) setAsking({ path, state });
    else navigate(path);
  }

  const dialog = (
    <Dialog open={asking !== null} onClose={() => setAsking(null)} role="alertdialog" className="modal-small" labelledBy={`${ids}-title`} describedBy={`${ids}-text`}>
      <h2 className="modal-title" id={`${ids}-title`}>Your last change hasn't saved</h2>
      <p className="modal-text" id={`${ids}-text`}>
        {asking?.state === "invalid"
          ? "A highlighted field needs fixing before it can be saved. Leave anyway?"
          : "It hasn't reached the server yet. Leave anyway?"}
      </p>
      <div className="modal-actions">
        <button type="button" className="button" data-autofocus onClick={() => setAsking(null)}>Stay</button>
        <button type="button" className="button button-danger" onClick={() => { if (asking) navigate(asking.path); }}>Leave</button>
      </div>
    </Dialog>
  );
  return { follow, dialog };
}

/* ---------- Page ---------- */

const BackToCheckouts = () => <a className="text-link" href="/" onClick={followLink}>Back to checkouts</a>;

/** The builder's own frame: the bar across the top, then whatever fills the rest of the window. */
function BuilderFrame({ title, bar, gone, onHome = followLink, children }: {
  title: string; bar?: ReactNode; gone?: boolean; children: ReactNode;
  /** What the link back to the list does when clicked. */
  onHome?: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  useGoogleFont("Inter");
  useEffect(() => { document.title = `${title} · NMI Checkout`; }, [title]);
  return (
    <div className="merchant builder" data-gone={gone ? "" : undefined}>
      <header className="builder-bar">
        <a className="builder-home" href="/" onClick={onHome} aria-label="Back to checkouts">
          <BackIcon />
          <span className="wordmark-text"><span className="wordmark-nmi">NMI</span> Checkout</span>
        </a>
        {bar}
      </header>
      {children}
    </div>
  );
}

export function BuilderPage({ id }: { id: string }) {
  const editor = useCheckoutEditor(id);
  const [device, setDevice] = useState<PreviewDevice>("desktop");
  const { config, validConfig, url } = editor;
  const leave = useLeaveGuard(editor);

  if (editor.notFound) {
    return (
      <MerchantShell title="Checkout not found">
        <p className="note">This checkout does not exist, or it was deleted.</p>
        <BackToCheckouts />
      </MerchantShell>
    );
  }
  if (editor.loadFailed) {
    return (
      <MerchantShell title="This checkout could not be loaded">
        <p className="note">Check your connection and reload the page.</p>
        <BackToCheckouts />
      </MerchantShell>
    );
  }
  if (editor.loading || !config || !validConfig || !url) {
    return (
      <BuilderFrame title="Checkout">
        <div className="builder-body" aria-busy="true">
          <p className="visually-hidden" role="status">Loading checkout</p>
          <div className="editor"><div className="editor-loading" /></div>
          <div className="preview" />
        </div>
      </BuilderFrame>
    );
  }

  // Deleted somewhere else while it was open here. It stays on screen, but nothing in it can be changed.
  const gone = editor.status.state === "gone";

  return (
    <BuilderFrame
      title={validConfig.name}
      gone={gone}
      onHome={leave.follow}
      bar={(
        <>
          <span className="builder-rule" aria-hidden="true" />
          <NameField editor={editor} readOnly={gone} />
          <SaveState state={editor.status.state} />
          <div className="builder-actions" inert={gone}>
            <ModeSwitch mode={config.mode} account={editor.account} onChange={(mode) => editor.update((draft) => { draft.mode = mode; })} />
            <Segmented label="Preview size" value={device} options={DEVICES} onChange={setDevice} />
            {/* Replaced by the sharing dialog later. Until then it opens the checkout itself, saved first. */}
            <a className="button button-primary builder-link" href={url} target="_blank" rel="noopener" onClick={() => { void editor.flush(); }}>
              Get link<OpenIcon />
            </a>
          </div>
        </>
      )}
    >
      <div className="builder-body" inert={gone}>
        <EditorPane editor={editor} />
        <Preview config={validConfig} id={id} device={device} />
      </div>
      {leave.dialog}
    </BuilderFrame>
  );
}
