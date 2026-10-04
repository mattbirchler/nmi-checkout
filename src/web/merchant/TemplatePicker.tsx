import { useEffect, useRef, useState } from "react";
import { navigate } from "../navigate";
import { merchantApi, type MerchantTemplate } from "./api";

type Props = { open: boolean; onClose: () => void };

const CloseIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

const Repeat = () => (
  <svg width="14" height="14" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path d="M4.5 8.5a5.5 5.5 0 0 1 9.7-2.8L15.5 7M15.5 3.8V7h-3.2M15.5 11.5a5.5 5.5 0 0 1-9.7 2.8L4.5 13M4.5 16.2V13h3.2"
      stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/**
 * How each starting point is offered: as an answer to "What are you taking payment for?", in the merchant's own
 * words, most common first. The template's label stays the new checkout's name. The picture is a sketch of what
 * the customer is asked to pay, not a preview of a real page: just enough to tell the four apart at a glance.
 */
const ANSWERS: { key: MerchantTemplate["key"]; answer: string; detail: string; art: React.ReactNode }[] = [
  {
    key: "order", answer: "I'm selling products", detail: "Items with prices, tax and shipping.",
    art: (
      <span className="art-rows">
        <span><i style={{ width: "62%" }} /><em>$28.00</em></span>
        <span><i style={{ width: "44%" }} /><em>$18.00</em></span>
        <span className="art-total"><b>Total</b><em>$46.00</em></span>
      </span>
    ),
  },
  {
    key: "invoice", answer: "I'm taking an invoice payment", detail: "A set amount for work you have billed.",
    art: <span className="art-amount"><small>Invoice 1042</small><strong>$485.00</strong></span>,
  },
  {
    key: "donation", answer: "I'm accepting donations", detail: "Supporters choose how much to give.",
    art: <span className="art-chips"><em>$25</em><em data-on="">$50</em><em>$100</em></span>,
  },
  {
    key: "membership", answer: "I'm selling a membership", detail: "A recurring charge, such as monthly dues.",
    art: <span className="art-amount"><strong>$29.00</strong><small><Repeat />every month</small></span>,
  },
];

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
                    <span className="choice-art" data-kind={a.key} aria-hidden="true">
                      <span className="art-sheet">{a.art}</span>
                    </span>
                    <span className="choice-text">
                      <span className="choice-label">{creating === t.key ? "Creating…" : a.answer}</span>
                      <span className="choice-description">{a.detail}</span>
                    </span>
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
