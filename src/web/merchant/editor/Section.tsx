import { useId, type ReactNode } from "react";

type Props = {
  /** Names the section in the page, so it can be found and scrolled to. */
  id: string;
  title: string;
  /** One line under the title that says what the section is set to. */
  summary?: string;
  open: boolean;
  onToggle: () => void;
  children?: ReactNode;
};

/**
 * One group of settings in the editor. The header is always on screen and the body shows when the section
 * is open. The editor keeps exactly one open, so the body stays mounted and keeps what was typed into it.
 */
export function Section({ id, title, summary, open, onToggle, children }: Props) {
  const ids = useId();
  return (
    <section className="panel" data-section={id} data-open={open ? "" : undefined}>
      <h2 className="panel-heading">
        <button type="button" className="panel-head" id={`${ids}-head`} aria-expanded={open} aria-controls={`${ids}-body`} onClick={onToggle}>
          <span className="panel-text">
            <span className="panel-title">{title}</span>
            {summary ? <span className="panel-summary">{summary}</span> : null}
          </span>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M4.5 6.25L8 9.75l3.5-3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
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
