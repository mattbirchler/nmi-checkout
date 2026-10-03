import { useEffect, useRef, useState } from "react";
import { navigate } from "../navigate";
import { merchantApi, type MerchantTemplate } from "./api";
import { CheckoutThumb } from "./CheckoutThumb";

type Props = { open: boolean; onClose: () => void };

const CloseIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

/**
 * The "New checkout" dialog: four starting points. Choosing one creates the checkout and opens its builder.
 * The native dialog keeps focus inside, closes on Escape and gives focus back to the button that opened it.
 */
export function TemplatePicker({ open, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const choices = useRef<HTMLDivElement>(null);
  // undefined: loading. null: failed to load.
  const [templates, setTemplates] = useState<MerchantTemplate[] | null | undefined>(undefined);
  const [creating, setCreating] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const load = () => {
    setTemplates(undefined);
    merchantApi.getTemplates().then(setTemplates, () => setTemplates(null));
  };
  // Loaded with the page, not with the dialog, so the choices are there the moment it opens.
  useEffect(load, []);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) {
      setFailed(false);
      el.showModal();
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  // The first choice takes focus, not the close button, so Enter does the likely thing.
  const ready = Array.isArray(templates);
  useEffect(() => {
    if (open && ready) choices.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [open, ready]);

  async function choose(template: MerchantTemplate) {
    if (creating) return;
    setCreating(template.key);
    setFailed(false);
    try {
      const created = await merchantApi.createCheckout({ ...template.config, name: template.label });
      navigate(`/builder/${encodeURIComponent(created.id)}`);
    } catch {
      setCreating(null);
      setFailed(true);
    }
  }

  return (
    <dialog
      ref={dialog} className="picker" aria-labelledby="picker-title" aria-describedby="picker-hint"
      onClose={onClose}
      // A click on the dialog itself is a click on the backdrop: everything inside sits in .picker-body.
      onClick={(e) => { if (e.target === e.currentTarget && !creating) e.currentTarget.close(); }}
      onCancel={(e) => { if (creating) e.preventDefault(); }}
    >
      <div className="picker-body">
        <header className="picker-head">
          <div>
            <h2 className="picker-title" id="picker-title">New checkout</h2>
            <p className="picker-hint" id="picker-hint">Pick a starting point. You can change everything afterwards.</p>
          </div>
          <button
            type="button" className="icon-button" aria-label="Close" disabled={creating !== null}
            onClick={() => dialog.current?.close()}
          >
            <CloseIcon />
          </button>
        </header>

        {templates === null ? (
          <div className="picker-error" role="alert">
            <p>The templates could not be loaded.</p>
            <button type="button" className="button" onClick={load}>Try again</button>
          </div>
        ) : (
          <div className="picker-choices" ref={choices} aria-busy={templates === undefined}>
            {templates === undefined
              ? Array.from({ length: 4 }, (_, i) => <div key={i} className="choice choice-loading" />)
              : templates.map((t) => (
                <button
                  key={t.key} type="button" className="choice"
                  aria-disabled={creating !== null && creating !== t.key}
                  data-creating={creating === t.key ? "" : undefined}
                  onClick={() => choose(t)}
                >
                  <CheckoutThumb config={t.config} />
                  <span className="choice-text">
                    <span className="choice-label">{creating === t.key ? "Creating…" : t.label}</span>
                    <span className="choice-description">{t.description}</span>
                  </span>
                </button>
              ))}
          </div>
        )}

        {failed ? <p className="picker-failed" role="alert">The checkout could not be created. Try again.</p> : null}
      </div>
    </dialog>
  );
}
