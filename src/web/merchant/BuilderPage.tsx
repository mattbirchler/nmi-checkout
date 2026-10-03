import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import type { CheckoutConfig } from "../../shared/config";
import { useGoogleFont } from "../checkout/useGoogleFont";
import { followLink } from "../navigate";
import type { Account } from "./api";
import { describeCharge } from "./describe";
import { MerchantShell } from "./MerchantShell";
import { Preview, type PreviewDevice } from "./Preview";
import type { SaveStatus } from "./saveQueue";
import { useCheckoutEditor, type CheckoutEditor } from "./useCheckoutEditor";

const icon = { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", "aria-hidden": true } as const;
const stroke = { stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const BackIcon = () => <svg {...icon}><path d="M9.75 3.5L5.25 8l4.5 4.5" {...stroke} /></svg>;
const ChevronIcon = () => <svg {...icon}><path d="M4.5 6.25L8 9.75l3.5-3.5" {...stroke} /></svg>;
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

type Option<T extends string> = { value: T; label: string; icon?: ReactNode };

/** A small either-or switch. Radio buttons underneath, so the arrow keys and screen readers treat it as one. */
function Segmented<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: Option<T>[]; onChange: (value: T) => void;
}) {
  const name = useId();
  const style = { "--count": options.length, "--index": options.findIndex((o) => o.value === value) } as CSSProperties;
  return (
    <div className="segmented" role="radiogroup" aria-label={label} style={style}>
      <span className="segmented-thumb" aria-hidden="true" />
      {options.map((o) => (
        <label key={o.value} className="segmented-option" data-selected={o.value === value ? "" : undefined} title={o.icon ? o.label : undefined}>
          <input
            type="radio" className="visually-hidden" name={name} value={o.value}
            checked={o.value === value} onChange={() => onChange(o.value)}
          />
          {o.icon ? <>{o.icon}<span className="visually-hidden">{o.label}</span></> : o.label}
        </label>
      ))}
    </div>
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
              <p className="mode-popover-title">Live keys are not configured.</p>
              <p>Add <code>LIVE_API</code>, <code>LIVE_V4</code> and <code>LIVE_PUBLIC</code> to <code>.env</code> and restart.</p>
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

type SectionProps = {
  id: string;
  title: string;
  /** One line under the title that says what the section is set to. */
  summary?: string;
  open: boolean;
  onOpen: () => void;
  children?: ReactNode;
};

/** One group of settings in the editor. The header is always on screen; the body shows when the section is open. */
export function Section({ id, title, summary, open, onOpen, children }: SectionProps) {
  const ids = useId();
  return (
    <section className="panel" data-section={id} data-open={open ? "" : undefined}>
      <h2 className="panel-heading">
        <button type="button" className="panel-head" id={`${ids}-head`} aria-expanded={open} aria-controls={`${ids}-body`} onClick={onOpen}>
          <span className="panel-text">
            <span className="panel-title">{title}</span>
            {summary ? <span className="panel-summary">{summary}</span> : null}
          </span>
          <ChevronIcon />
        </button>
      </h2>
      <div className="panel-reveal" id={`${ids}-body`} role="region" aria-labelledby={`${ids}-head`} inert={!open}>
        <div className="panel-clip">
          <div className="panel-body">{children}</div>
        </div>
      </div>
    </section>
  );
}

const FIELD_NAMES = {
  email: "email", phone: "phone", company: "company", billingAddress: "billing address", shippingAddress: "shipping address",
} as const;

function collectSummary({ fields }: CheckoutConfig): string {
  const names: string[] = (Object.keys(FIELD_NAMES) as (keyof typeof FIELD_NAMES)[])
    .filter((key) => fields[key] !== "off")
    .map((key) => FIELD_NAMES[key]);
  if (fields.custom.length) names.push(`${fields.custom.length} custom`);
  if (!names.length) return "Card details only";
  const text = names.join(", ");
  return text[0]!.toUpperCase() + text.slice(1);
}

const SECTIONS: { id: string; title: string; summary: (config: CheckoutConfig) => string }[] = [
  { id: "charge", title: "What you're charging", summary: (c) => describeCharge(c.charge) },
  { id: "fields", title: "What you collect", summary: collectSummary },
  { id: "content", title: "Content", summary: (c) => c.content.headline },
  { id: "branding", title: "Branding", summary: (c) => `${c.branding.font}, ${c.branding.theme}, ${c.branding.layout} layout` },
  { id: "payment", title: "Payment options", summary: (c) => (c.customer.offerSave ? "Card, with the option to save it" : "Card") },
];

const TABS = [{ key: "editor", label: "Editor" }, { key: "developers", label: "Developers" }] as const;
type TabKey = (typeof TABS)[number]["key"];

function EditorPane({ editor }: { editor: CheckoutEditor }) {
  const config = editor.config!;
  const [tab, setTab] = useState<TabKey>("editor");
  const [openSection, setOpenSection] = useState(SECTIONS[0]!.id);
  const ids = useId();
  const tabs = useRef<HTMLDivElement>(null);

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

      <div className="editor-scroll" role="tabpanel" id={`${ids}-panel`} aria-labelledby={`${ids}-tab-${tab}`}>
        {tab === "editor" ? (
          SECTIONS.map((s) => (
            <Section
              key={s.id} id={s.id} title={s.title} summary={s.summary(config)}
              open={openSection === s.id} onOpen={() => setOpenSection(s.id)}
            >
              <p className="panel-empty">The settings for this section are coming next.</p>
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

/* ---------- Page ---------- */

const BackToCheckouts = () => <a className="text-link" href="/" onClick={followLink}>Back to checkouts</a>;

/** The builder's own frame: the bar across the top, then whatever fills the rest of the window. */
function BuilderFrame({ title, bar, gone, children }: { title: string; bar?: ReactNode; gone?: boolean; children: ReactNode }) {
  useGoogleFont("Inter");
  useEffect(() => { document.title = `${title} · NMI Checkout`; }, [title]);
  return (
    <div className="merchant builder" data-gone={gone ? "" : undefined}>
      <header className="builder-bar">
        <a className="builder-home" href="/" onClick={followLink} aria-label="Back to checkouts">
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
    </BuilderFrame>
  );
}
