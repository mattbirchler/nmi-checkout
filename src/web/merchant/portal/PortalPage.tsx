import { useEffect, useId, useState } from "react";
import type { Plan, PortalConfig } from "../../../shared/portal";
import { ManagePage } from "../../manage/ManagePage";
import { followLink } from "../../navigate";
import { useAccount } from "../accountStore";
import { merchantApi } from "../api";
import { BuilderFrame, DEVICES, ModeSwitch } from "../BuilderPage";
import { BrandingSection, describeBranding } from "../editor/BrandingSection";
import { Segmented } from "../editor/controls";
import { Section } from "../editor/Section";
import { MerchantShell } from "../MerchantShell";
import { Preview } from "../Preview";
import { defaultDevice, type PreviewDevice } from "../previewFrame";
import { ActionsSection } from "./ActionsSection";
import { PortalContentSection } from "./PortalContentSection";
import { PortalDevelopers } from "./PortalDevelopers";
import { PortalLinkDialog } from "./PortalLinkDialog";
import { samplePortal } from "./samplePortal";
import { usePortalEditor, type PortalEditor, type PortalSaveState } from "./usePortalEditor";

/** What a portal lets its subscribers do, in a line. */
export function describeActions({ actions, plans }: Pick<PortalConfig, "actions" | "plans">): string {
  const parts = [
    actions.switchPlan && plans.length > 1 ? "switch plans" : "",
    actions.changeCard ? "update their card" : "",
    actions.history ? "see payments" : "",
    actions.cancel ? "cancel" : "",
  ].filter(Boolean);
  if (parts.length === 0) return "View only";
  const text = parts.join(", ");
  return text[0]!.toUpperCase() + text.slice(1);
}

const SECTIONS = [
  { id: "actions", title: "What subscribers can do", summary: describeActions },
  { id: "content", title: "Content", summary: (c: PortalConfig) => c.content.headline || "No headline" },
  { id: "branding", title: "Branding", summary: (c: PortalConfig) => describeBranding(c.branding) },
] as const;
type SectionId = (typeof SECTIONS)[number]["id"];
const TABS = [{ key: "editor", label: "Editor" }, { key: "developers", label: "Developers" }] as const;
type TabKey = (typeof TABS)[number]["key"];

const SAVE_TEXT: Record<PortalSaveState, string> = {
  saved: "Saved", saving: "Saving", invalid: "Fix the highlighted fields", failed: "Couldn't save. Check your connection.",
};

/** The portal's name, edited in place, the way a checkout's is. */
function NameField({ editor }: { editor: PortalEditor }) {
  const config = editor.config!;
  const error = editor.errorFor("name");
  const errorId = useId();
  return (
    <>
      <label className="name-field" data-value={config.name || " "}>
        <span className="visually-hidden">Portal name</span>
        <input
          type="text" value={config.name} maxLength={80} spellCheck={false} autoComplete="off"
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
      {error ? <p className="name-error" id={errorId}>{error}</p> : null}
    </>
  );
}

const BackToCheckouts = () => <a className="text-link" href="/" onClick={followLink}>Back to checkouts</a>;

/** The builder for a subscription portal: its settings on the left, the page a subscriber sees on the right. */
export function PortalPage({ id }: { id: string }) {
  const editor = usePortalEditor(id);
  const account = useAccount() ?? null;
  const [open, setOpen] = useState<SectionId>("actions");
  const [tab, setTab] = useState<TabKey>("editor");
  const [device, setDevice] = useState<PreviewDevice>(() => defaultDevice(window.innerWidth));
  const [linking, setLinking] = useState(false);
  // undefined: loading. null: the account's plans could not be read.
  const [plans, setPlans] = useState<Plan[] | null | undefined>(undefined);
  const ids = useId();
  const { config, validConfig } = editor;
  const mode = validConfig?.mode;

  useEffect(() => {
    if (!mode) return;
    let current = true;
    setPlans(undefined);
    merchantApi.listPlans(mode).then(
      (r) => { if (current) setPlans(r.available ? r.plans : null); },
      () => { if (current) setPlans(null); },
    );
    return () => { current = false; };
  }, [mode]);

  // A change that has not reached the server yet would be lost with the page.
  const unsaved = editor.saving === "saving" || editor.saving === "failed";
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  if (editor.notFound) {
    return (
      <MerchantShell title="Portal not found">
        <p className="note">This portal does not exist, or it was deleted.</p>
        <BackToCheckouts />
      </MerchantShell>
    );
  }
  if (editor.loading || !config || !validConfig) {
    return (
      <BuilderFrame title="Subscription portal">
        <div className="builder-body" aria-busy="true">
          <p className="visually-hidden" role="status">Loading portal</p>
          <div className="editor"><div className="editor-loading" /></div>
          <div className="preview" />
        </div>
      </BuilderFrame>
    );
  }

  return (
    <BuilderFrame
      title={validConfig.name}
      live={config.mode === "live"}
      lead={(
        <>
          <span className="builder-rule" aria-hidden="true" />
          <NameField editor={editor} />
          <p className="save-state" role="status" data-state={editor.saving === "failed" ? "error" : editor.saving}>{SAVE_TEXT[editor.saving]}</p>
        </>
      )}
      bar={(
        <>
          <div className="builder-device">
            <Segmented label="Preview size" value={device} options={DEVICES} onChange={setDevice} />
          </div>
          <div className="builder-actions">
            <ModeSwitch
              what="portal" mode={config.mode} account={account}
              // Plans belong to an account, so the other mode's account has none of the ones chosen here.
              onChange={(next) => editor.update((draft) => { draft.mode = next; draft.plans = []; })}
            />
            <button type="button" className="button button-primary builder-link" aria-haspopup="dialog" disabled={editor.saving !== "saved"} onClick={() => setLinking(true)}>
              Get link
            </button>
          </div>
        </>
      )}
    >
      <div className="builder-body" data-tab={tab}>
        <aside className="editor" aria-label="Portal settings">
          <div className="editor-tabs" role="tablist" aria-label="Builder">
            {TABS.map((t) => (
              <button
                key={t.key} type="button" role="tab" className="editor-tab" data-tab={t.key}
                id={`${ids}-tab-${t.key}`} aria-controls={`${ids}-panel-${t.key}`} aria-selected={tab === t.key}
                onClick={() => setTab(t.key)}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="editor-scroll" role="tabpanel" id={`${ids}-panel-editor`} aria-labelledby={`${ids}-tab-editor`} data-pane="editor" hidden={tab !== "editor"}>
            {SECTIONS.map((s) => (
              <Section key={s.id} id={s.id} title={s.title} summary={s.summary(validConfig)} open={open === s.id} onToggle={() => setOpen(s.id)}>
                {s.id === "actions" ? <ActionsSection editor={editor} plans={plans} />
                  : s.id === "content" ? <PortalContentSection editor={editor} />
                  : <BrandingSection editor={editor} />}
              </Section>
            ))}
          </div>
          <div className="editor-scroll" role="tabpanel" id={`${ids}-panel-developers`} aria-labelledby={`${ids}-tab-developers`} data-pane="developers" hidden={tab !== "developers"}>
            <PortalDevelopers portalId={id} />
          </div>
        </aside>
        <Preview id={id} device={device} address="/m/…" watch={validConfig}>
          <ManagePage portal={samplePortal(validConfig, plans ?? [])} token="preview" preview />
        </Preview>
      </div>
      <PortalLinkDialog open={linking} portalId={id} portalName={validConfig.name} mode={validConfig.mode} onClose={() => setLinking(false)} />
    </BuilderFrame>
  );
}
