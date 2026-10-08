import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type Ref } from "react";
import type { CheckoutConfig } from "../../shared/config";
import { followLink, navigate } from "../navigate";
import type { Account } from "./api";
import { BuilderUnavailable } from "./BuilderUnavailable";
import { describeCharge } from "./describe";
import { DevelopersPanel, useSavedCardLookup, type SavedCardLookup } from "./dev/DevelopersPanel";
import { Dialog } from "./Dialog";
import { AfterSection, describeAfter } from "./editor/AfterSection";
import { BrandingSection, describeBranding } from "./editor/BrandingSection";
import { ChargeSection } from "./editor/ChargeSection";
import { ContentSection, describeContent } from "./editor/ContentSection";
import { Segmented, type Option } from "./editor/controls";
import { GetLink } from "./GetLink";
import { describeFields, FieldsSection } from "./editor/FieldsSection";
import { describePayment, PaymentSection, SURCHARGE_TURNED_OFF } from "./editor/PaymentSection";
import { Section } from "./editor/Section";
import { MerchantShell, NmiLogo, useMerchantFont } from "./MerchantShell";
import { Preview } from "./Preview";
import { defaultDevice, type PreviewDevice } from "./previewFrame";
import type { SaveStatus } from "./saveQueue";
import { placeOfError, unsavedOnLeave, type Place } from "./saveState";
import { previewSurcharge } from "./surchargeToggle";
import { useCheckoutEditor, type CheckoutEditor } from "./useCheckoutEditor";

const icon = { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", "aria-hidden": true } as const;
const stroke = { stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const BackIcon = () => <svg {...icon}><path d="M9.75 3.5L5.25 8l4.5 4.5" {...stroke} /></svg>;
const DesktopIcon = () => <svg {...icon}><rect x="1.75" y="2.75" width="12.5" height="8.5" rx="1.5" {...stroke} /><path d="M5.75 13.75h4.5" {...stroke} /></svg>;
const PhoneIcon = () => <svg {...icon}><rect x="4.25" y="1.75" width="7.5" height="12.5" rx="1.75" {...stroke} /><path d="M7.25 12h1.5" {...stroke} /></svg>;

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

/** There is no save button. This says where the merchant's changes are, and leads to whatever is holding them up. */
function SaveState({ state, onFix }: { state: SaveStatus["state"]; onFix: () => void }) {
  const mark = (
    <span className="save-state-mark" aria-hidden="true">
      {state === "saved" ? <svg {...icon}><path d="M3.75 8.5l2.75 2.75 5.75-6" {...stroke} /></svg> : null}
    </span>
  );
  return (
    <p className="save-state" role="status" data-state={state}>
      {state === "invalid" ? (
        // The field may be in a section that is closed. This opens it and puts the cursor there.
        <button type="button" className="save-state-fix" onClick={onFix}>{mark}{SAVE_TEXT[state]}</button>
      ) : (
        <>{mark}{SAVE_TEXT[state]}</>
      )}
      {state === "gone" ? <a className="save-state-link" href="/" onClick={followLink}>Back to checkouts</a> : null}
    </p>
  );
}

const MODES: Option<CheckoutConfig["mode"]>[] = [{ value: "test", label: "Test" }, { value: "live", label: "Live" }];
export const DEVICES: Option<PreviewDevice>[] = [
  { value: "desktop", label: "Desktop preview", icon: <DesktopIcon /> },
  { value: "phone", label: "Phone preview", icon: <PhoneIcon /> },
];

/** What the merchant is told when they ask for Live. */
type LiveAnswer = "confirm" | "not-set-up" | "unknown";

/**
 * Test or Live. Going live is never one click: the merchant is asked first, in plain words, because from then
 * on the link charges real cards. On an account that cannot take live payments yet it says so instead.
 */
export function ModeSwitch({ mode, account, onChange, what = "checkout" }: {
  mode: CheckoutConfig["mode"]; account: Account | null; onChange: (mode: CheckoutConfig["mode"]) => void;
  /** What is being switched, as the dialog names it. */
  what?: "checkout" | "portal";
}) {
  const [asking, setAsking] = useState<LiveAnswer | null>(null);
  const ids = useId();

  function choose(next: CheckoutConfig["mode"]) {
    if (next === mode) return;
    if (next === "test") return onChange("test");
    setAsking(!account ? "unknown" : account.modes.live ? "confirm" : "not-set-up");
  }
  const close = () => setAsking(null);

  return (
    <div className="mode">
      {mode === "live" ? <p className="live-flag"><span className="live-dot" aria-hidden="true" />Live: real payments</p> : null}
      <Segmented label="Mode" value={mode} options={MODES} onChange={choose} />
      <Dialog open={asking !== null} onClose={close} role="alertdialog" className="modal-small" labelledBy={`${ids}-title`} describedBy={`${ids}-text`}>
        {asking === "confirm" ? (
          <>
            <h2 className="modal-title" id={`${ids}-title`}>Switch this {what} to Live?</h2>
            <p className="modal-text" id={`${ids}-text`}>
              {what === "portal"
                ? "It will then manage subscriptions in your live account, where changes and cancellations are real."
                : "Anyone who pays at its link will be charged real money. Test cards will stop working on it."}
            </p>
            <div className="modal-actions">
              <button type="button" className="button" data-autofocus onClick={close}>Keep in Test</button>
              <button type="button" className="button button-live" onClick={() => { onChange("live"); close(); }}>Switch to Live</button>
            </div>
          </>
        ) : (
          <>
            <h2 className="modal-title" id={`${ids}-title`}>
              {asking === "not-set-up" ? "Live payments need your live API keys" : "We couldn't check this account"}
            </h2>
            <p className="modal-text" id={`${ids}-text`}>
              {asking === "not-set-up"
                ? `This ${what} works on your test account in the meantime. Add your live API keys from the Checkouts page, under API keys, and you can switch it to Live here.`
                : "We couldn't confirm that live payments are set up. Reload the page and try again."}
            </p>
            <div className="modal-actions">
              <button type="button" className="button" data-autofocus onClick={close}>OK</button>
            </div>
          </>
        )}
      </Dialog>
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

type SectionId = Exclude<Place, "name">;

const SECTIONS: { id: SectionId; title: string; summary: (config: CheckoutConfig) => string }[] = [
  { id: "charge", title: "What you're charging", summary: (c) => describeCharge(c.charge) },
  { id: "fields", title: "What you collect", summary: (c) => describeFields(c.fields) },
  { id: "content", title: "Content", summary: (c) => describeContent(c.content) },
  { id: "branding", title: "Branding", summary: (c) => describeBranding(c.branding) },
  { id: "payment", title: "Payment options", summary: describePayment },
  { id: "after", title: "After payment", summary: describeAfter },
];

/** The settings inside a section. */
function SectionBody({ id, editor, onShowSurcharge }: { id: SectionId; editor: CheckoutEditor; onShowSurcharge: () => void }) {
  if (id === "charge") return <ChargeSection editor={editor} />;
  if (id === "fields") return <FieldsSection editor={editor} onShowSurcharge={onShowSurcharge} />;
  if (id === "content") return <ContentSection editor={editor} />;
  if (id === "branding") return <BrandingSection editor={editor} />;
  if (id === "after") return <AfterSection editor={editor} />;
  return <PaymentSection editor={editor} />;
}

/** How long a section takes to open. The stylesheet's transition on .panel-reveal uses the same figure. */
const SECTION_OPEN_MS = 220;

const TABS = [{ key: "editor", label: "Editor" }, { key: "developers", label: "Developers" }] as const;
type TabKey = (typeof TABS)[number]["key"];

/** Where each tab's pane was scrolled to when it was last left. */
type PaneScroll = Record<TabKey, number>;

function EditorPane({ editor, tab, onTab, openSection, onOpen, onShowSurcharge, lookup, scrolled }: {
  editor: CheckoutEditor; tab: TabKey; onTab: (tab: TabKey) => void; openSection: SectionId; onOpen: (id: SectionId) => void;
  /** Opens "Payment options" and puts the focus on the surcharge switch. */
  onShowSurcharge: () => void;
  lookup: SavedCardLookup; scrolled: { current: PaneScroll };
}) {
  // The headers describe the checkout as it is saved. A half-typed value is not a charge that can be described.
  const config = editor.validConfig!;
  const ids = useId();
  const tabs = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const devScroller = useRef<HTMLDivElement>(null);

  // Both tabs stay mounted and only one is shown. Each is put back where it was scrolled to when it was left,
  // which a hidden element does not promise to remember on its own.
  useLayoutEffect(() => {
    const pane = (tab === "editor" ? scroller : devScroller).current;
    if (pane) pane.scrollTop = scrolled.current[tab];
  }, [tab, scrolled]);

  // Sections changing height under a pane that was scrolled leave it wherever the arithmetic lands: the open
  // section's header out of sight above, or some header cut through by the pane's top edge. Once the sections
  // have finished, the pane is moved so the open header is in view and no header is left cut in two.
  useEffect(() => {
    const timer = setTimeout(() => {
      const pane = scroller.current;
      const open = pane?.querySelector(".panel[data-open] .panel-head");
      if (!pane || !open) return;
      const top = pane.getBoundingClientRect().top;
      const above = (head: Element) => top - head.getBoundingClientRect().top;
      const cut = Array.from(pane.querySelectorAll(".panel-head")).find((head) => {
        const box = head.getBoundingClientRect();
        return box.top < top && box.bottom > top;
      });
      // Only this pane is scrolled. scrollIntoView would also move anything around it that can scroll.
      const hidden = Math.max(above(open), cut ? above(cut) : 0);
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (hidden > 0) pane.scrollBy({ top: -hidden, behavior: calm ? "auto" : "smooth" });
    }, SECTION_OPEN_MS + 20);
    return () => clearTimeout(timer);
  }, [openSection]);

  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const next: TabKey = tab === "editor" ? "developers" : "editor";
    onTab(next);
    tabs.current?.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus();
  }

  return (
    <aside className="editor" aria-label="Checkout settings">
      <div className="editor-tabs" role="tablist" aria-label="Builder" ref={tabs} onKeyDown={onTabKey}>
        {TABS.map((t) => (
          <button
            key={t.key} type="button" role="tab" className="editor-tab" data-tab={t.key}
            id={`${ids}-tab-${t.key}`} aria-controls={`${ids}-panel-${t.key}`}
            aria-selected={tab === t.key} tabIndex={tab === t.key ? 0 : -1}
            onClick={() => onTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="editor-scroll" role="tabpanel" id={`${ids}-panel-editor`} aria-labelledby={`${ids}-tab-editor`} data-pane="editor" hidden={tab !== "editor"} ref={scroller}>
        {SECTIONS.map((s) => (
          <Section
            key={s.id} id={s.id} title={s.title}
            summary={s.id === "payment" ? describePayment(config, editor.surchargeTurnedOff) : s.summary(config)}
            open={openSection === s.id} onToggle={() => onOpen(s.id)}
          >
            <SectionBody id={s.id} editor={editor} onShowSurcharge={onShowSurcharge} />
          </Section>
        ))}
        {/* Out here, not in its section: the edit that turns surcharging off is usually made with that section closed. */}
        <p className="visually-hidden" role="status">{editor.surchargeTurnedOff ? SURCHARGE_TURNED_OFF : ""}</p>
      </div>
      <div className="editor-scroll" role="tabpanel" id={`${ids}-panel-developers`} aria-labelledby={`${ids}-tab-developers`} data-pane="developers" hidden={tab !== "developers"} ref={devScroller}>
        <DevelopersPanel editor={editor} active={tab === "developers"} lookup={lookup} />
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
  // True from the click until the save has answered or the wait is up, so the link can say what it is doing.
  const [saving, setSaving] = useState(false);
  const ids = useId();

  async function follow(event: MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (saving) return;
    const path = event.currentTarget.pathname + event.currentTarget.search;
    // With nothing waiting there is nothing to say, and the page is left at once.
    if (unsavedOnLeave(editor.status.state)) setSaving(true);
    const slow = new Promise<SaveStatus["state"]>((resolve) => setTimeout(() => resolve("saving"), LEAVE_WAIT_MS));
    const state = await Promise.race([editor.flush(), slow]);
    setSaving(false);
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
  return { follow, saving, dialog };
}

/* ---------- Page ---------- */

const BackToCheckouts = () => <a className="text-link" href="/" onClick={followLink}>Back to checkouts</a>;

/** The builder's own frame: the bar across the top, then whatever fills the rest of the window. */
export function BuilderFrame({ title, lead, bar, gone, live, leaving, frameRef, onHome = followLink, children }: {
  title: string; gone?: boolean; live?: boolean; frameRef?: Ref<HTMLDivElement>; children: ReactNode;
  /** The link home was clicked and the last change is being saved before the page is left. */
  leaving?: boolean;
  /** What follows the link home on the left of the bar, and what fills the rest of it. */
  lead?: ReactNode; bar?: ReactNode;
  /** What the link back to the list does when clicked. */
  onHome?: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  useMerchantFont();
  useEffect(() => { document.title = `${title} · NMI Checkout`; }, [title]);
  return (
    <div className="merchant builder" ref={frameRef} data-gone={gone ? "" : undefined}>
      <header className="builder-bar" data-mode={live ? "live" : undefined}>
        <div className="builder-lead">
          <span className="builder-logo"><NmiLogo /></span>
          <a className="builder-home" href="/" onClick={onHome} aria-label="Back to checkouts" aria-busy={leaving || undefined}>
            {leaving ? <span className="builder-home-spinner" aria-hidden="true" /> : <BackIcon />}
            {/* Both share one cell, so the link keeps its width while it says it is saving. */}
            <span className="wordmark-text">
              <span className="wordmark-name" aria-hidden={leaving}>Checkouts</span>
              <span className="wordmark-saving" aria-hidden={!leaving}>Saving...</span>
            </span>
          </a>
          <span className="visually-hidden" role="status">{leaving ? "Saving your last change" : ""}</span>
          {lead}
        </div>
        {bar}
      </header>
      {children}
    </div>
  );
}

/** How long after a section is asked to open its field can be scrolled to: once the section has its full height. */
const FOCUS_SETTLE_MS = SECTION_OPEN_MS + 60;

export function BuilderPage({ id }: { id: string }) {
  const editor = useCheckoutEditor(id);
  const lookup = useSavedCardLookup(id, editor);
  // The desktop page where the window has room to show it at a readable size, else the phone.
  const [device, setDevice] = useState<PreviewDevice>(() => defaultDevice(window.innerWidth));
  const [tab, setTab] = useState<TabKey>("editor");
  const [openSection, setOpenSection] = useState<SectionId>(SECTIONS[0]!.id);
  // Set when the merchant asks to be taken to the field that cannot be saved.
  // Or to a control by name: `selector` finds it inside the section.
  const [fixing, setFixing] = useState<{ place: Place; selector?: string } | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const { config, validConfig, url } = editor;
  const leave = useLeaveGuard(editor);

  // Every change of tab comes through here, so the pane being left always has its scroll position noted.
  const paneScroll = useRef<PaneScroll>({ editor: 0, developers: 0 });
  function showTab(next: TabKey) {
    if (next === tab) return;
    paneScroll.current[tab] = frame.current?.querySelector(`.editor-scroll[data-pane="${tab}"]`)?.scrollTop ?? 0;
    setTab(next);
  }

  function fixFirst() {
    const place = placeOfError(editor.status.errors[0]?.field ?? "");
    if (place !== "name") {
      // The field is in the editor, whichever tab is showing and whichever section is open.
      showTab("editor");
      setOpenSection(place);
    }
    setFixing({ place });
  }
  function showSurcharge() {
    setOpenSection("payment");
    setFixing({ place: "payment", selector: ".ed-surcharge input" });
  }

  // Outlives the render that starts it: clearing `fixing` below re-runs the effect, and must not cancel this.
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (settle.current) clearTimeout(settle.current); }, []);

  // Runs once the section is open on screen, so the field in it can take the focus.
  useEffect(() => {
    if (!fixing) return;
    const root = frame.current;
    const field = fixing.place === "name"
      ? root?.querySelector<HTMLElement>(".name-field input")
      : fixing.selector
      ? root?.querySelector<HTMLElement>(`.panel[data-section="${fixing.place}"] ${fixing.selector}`)
      : root?.querySelector<HTMLElement>(`.panel[data-section="${fixing.place}"] [aria-invalid="true"]`)
        ?? root?.querySelector<HTMLElement>(`.panel[data-section="${fixing.place}"] .panel-head`);
    // Not scrolled to yet: the sections are still changing height, and where the field ends up is not known.
    field?.focus({ preventScroll: true });
    if (settle.current) clearTimeout(settle.current);
    settle.current = setTimeout(() => {
      settle.current = null;
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      field?.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
    }, FOCUS_SETTLE_MS);
    setFixing(null);
  }, [fixing]);

  if (editor.notFound) {
    return (
      <MerchantShell title="Checkout not found">
        <p className="note">This checkout does not exist, or it was deleted.</p>
        <BackToCheckouts />
      </MerchantShell>
    );
  }
  if (editor.localOnly) return <BuilderUnavailable />;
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
      live={config.mode === "live"}
      leaving={leave.saving}
      frameRef={frame}
      onHome={leave.follow}
      lead={(
        <>
          <span className="builder-rule" aria-hidden="true" />
          <NameField editor={editor} readOnly={gone} />
          <SaveState state={editor.status.state} onFix={fixFirst} />
        </>
      )}
      bar={(
        <>
          <div className="builder-device" inert={gone}>
            <Segmented label="Preview size" value={device} options={DEVICES} onChange={setDevice} />
          </div>
          <div className="builder-actions" inert={gone}>
            <ModeSwitch mode={config.mode} account={editor.account} onChange={(mode) => editor.update((draft) => { draft.mode = mode; })} />
            <GetLink editor={editor} url={url} onFix={fixFirst} />
          </div>
        </>
      )}
    >
      <div className="builder-body" inert={gone} data-tab={tab}>
        <EditorPane editor={editor} tab={tab} onTab={showTab} openSection={openSection} onOpen={setOpenSection} onShowSurcharge={showSurcharge} lookup={lookup} scrolled={paneScroll} />
        <Preview
          config={validConfig} id={id} device={device} savedCard={lookup.state === "found" ? lookup.card : null}
          surchargePercent={previewSurcharge(validConfig, editor.surchargeAccount ?? null)?.displayPercent ?? null}
        />
      </div>
      {leave.dialog}
    </BuilderFrame>
  );
}
