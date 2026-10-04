import { useEffect, useRef, useState } from "react";
import { navigate } from "../navigate";
import { merchantApi, type MerchantTemplate } from "./api";

type Props = { open: boolean; onClose: () => void };

const CloseIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

const icon = { width: 20, height: 20, viewBox: "0 0 20 20", fill: "none", "aria-hidden": true } as const;
const line = { stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;

/**
 * How each starting point is offered: as an answer to "What are you taking payment for?", in the merchant's own
 * words, most common first. The template's label stays the new checkout's name.
 */
const ANSWERS: { key: MerchantTemplate["key"]; answer: string; detail: string; icon: React.ReactNode }[] = [
  {
    key: "order", answer: "I'm selling products", detail: "Items with prices, tax and shipping.",
    icon: <svg {...icon}><path d="M4.5 7h11l-.8 9.2a1 1 0 0 1-1 .8H6.3a1 1 0 0 1-1-.8L4.5 7z" {...line} /><path d="M7.5 9V6a2.5 2.5 0 0 1 5 0v3" {...line} /></svg>,
  },
  {
    key: "invoice", answer: "I'm taking an invoice payment", detail: "A set amount for work you have billed.",
    icon: <svg {...icon}><path d="M6 3h6l3 3v10a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" {...line} /><path d="M8 9.5h4M8 12.5h4" {...line} /></svg>,
  },
  {
    key: "donation", answer: "I'm accepting donations", detail: "Supporters choose how much to give.",
    icon: <svg {...icon}><path d="M10 16s-5.5-3.2-5.5-7.2A3 3 0 0 1 10 7.2a3 3 0 0 1 5.5 1.6C15.5 12.8 10 16 10 16z" {...line} /></svg>,
  },
  {
    key: "membership", answer: "I'm selling a membership", detail: "A recurring charge, such as monthly dues.",
    icon: <svg {...icon}><path d="M4.5 8.5a5.5 5.5 0 0 1 9.7-2.800L15.5 7" {...line} /><path d="M15.5 3.800V7h-3.2" {...line} /><path d="M15.5 11.500a5.5 5.5 0 0 1-9.7 2.800L4.5 13" {...line} /><path d="M4.5 16.200V13h3.2" {...line} /></svg>,
  },
];

const Chevron = () => (
  <svg className="choice-go" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M6 3.5 10.5 8 6 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/**
 * The "New checkout" dialog: one question with four answers. Choosing one creates the checkout and opens its builder.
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
            <h2 className="picker-title" id="picker-title">What are you taking payment for?</h2>
            <p className="picker-hint" id="picker-hint">Pick the closest fit. You can change everything afterwards.</p>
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
              : ANSWERS.flatMap((a) => {
                const t = templates.find((x) => x.key === a.key);
                if (!t) return [];
                return [(
                  <button
                    key={t.key} type="button" className="choice"
                    aria-disabled={creating !== null && creating !== t.key}
                    data-creating={creating === t.key ? "" : undefined}
                    onClick={() => choose(t)}
                  >
                    <span className="choice-icon">{a.icon}</span>
                    <span className="choice-text">
                      <span className="choice-label">{creating === t.key ? "Creating…" : a.answer}</span>
                      <span className="choice-description">{a.detail}</span>
                    </span>
                    <Chevron />
                  </button>
                )];
              })}
          </div>
        )}

        {failed ? <p className="picker-failed" role="alert">The checkout could not be created. Try again.</p> : null}
      </div>
    </dialog>
  );
}
