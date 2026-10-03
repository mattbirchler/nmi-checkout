import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { tokenize, type Language } from "./highlight";

const icon = { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", "aria-hidden": true } as const;
const stroke = { stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const CopyIcon = () => <svg {...icon}><rect x="5.75" y="5.75" width="7.5" height="7.5" rx="1.75" {...stroke} /><path d="M10.25 5.5V4.5a1.75 1.75 0 00-1.75-1.75h-4A1.75 1.75 0 002.75 4.5v4a1.75 1.75 0 001.75 1.75h1" {...stroke} /></svg>;
const CheckIcon = () => <svg {...icon}><path d="M3.5 8.5l3 3 6-6.5" {...stroke} strokeWidth={1.75} /></svg>;

/** How long a copy button says "Copied". */
const COPIED_MS = 1500;

/**
 * Copies `text` and says so for a moment. Where the browser has no clipboard to write to, what `fallback`
 * returns (when there is one) is selected instead, ready for the merchant's own copy.
 */
export function CopyButton({ text, label, className, fallback }: {
  text: string; label: string; className: string; fallback?: () => HTMLElement | null;
}) {
  const [copied, setCopied] = useState<"no" | "yes" | "failed">("no");

  useEffect(() => {
    if (copied === "no") return;
    const timer = setTimeout(() => setCopied("no"), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("yes");
    } catch {
      const target = fallback?.();
      if (target) {
        const range = document.createRange();
        range.selectNodeContents(target);
        const selection = getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
      setCopied("failed");
    }
  }

  return (
    <>
      <button type="button" className={className} data-copied={copied === "yes" ? "" : undefined} onClick={copy}>
        {/* Both labels share one cell, so the button is as wide as the longer and does not move when they swap. */}
        <span className="dev-copy-label" aria-hidden={copied === "yes"}><CopyIcon />{label}</span>
        <span className="dev-copy-label" aria-hidden={copied !== "yes"}><CheckIcon />Copied</span>
      </button>
      <span className="visually-hidden" role="status">
        {copied === "yes" ? "Copied" : copied === "failed" ? (fallback ? "Couldn't copy. It is selected, so press Ctrl or Command and C." : "Couldn't copy.") : ""}
      </span>
    </>
  );
}

/** Lines that have just changed. A new `id` starts their highlight again. */
export type Flash = { id: number; lines: number[] };

type Props = {
  code: string;
  language: Language;
  /** What sits at the left of the block's header: a title, or the tabs that choose what the block shows. */
  header: ReactNode;
  /** The name a screen reader gives the code. */
  label: string;
  /** Set when the code is the panel of the tabs in `header`: the id their aria-controls points at. */
  panelId?: string;
  flash?: Flash | null;
  size?: "request" | "response";
};

/**
 * Code on a dark surface: colored, numbered, copied with one button. Long lines scroll sideways and are never
 * wrapped, so what is on screen is what is copied. The numbers are drawn by the stylesheet, which keeps them
 * out of a selection.
 */
export function CodeBlock({ code, language, header, label, panelId, flash, size = "request" }: Props) {
  const lines = useMemo(() => tokenize(code, language), [code, language]);
  const changed = useMemo(() => new Set(flash?.lines), [flash]);
  const scroller = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLElement>(null);

  // A change further down than the block shows is brought into view, inside the block only.
  useEffect(() => {
    const box = scroller.current;
    const first = box?.querySelector<HTMLElement>("[data-changed]");
    if (!flash || !box || !first) return;
    const top = first.offsetTop;
    const hidden = top < box.scrollTop || top + first.offsetHeight > box.scrollTop + box.clientHeight;
    if (!hidden) return;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    box.scrollTo({ top: Math.max(0, top - box.clientHeight / 3), behavior: calm ? "auto" : "smooth" });
  }, [flash]);

  return (
    <div className="dev-code" data-size={size}>
      <div className="dev-code-head">
        {header}
        <CopyButton text={code} label="Copy" className="dev-copy" fallback={() => text.current} />
      </div>
      <div
        className="dev-code-scroll" ref={scroller} tabIndex={0}
        role={panelId ? "tabpanel" : "region"} id={panelId} aria-label={label}
      >
        <pre className="dev-code-pre">
          <code className="dev-code-lines" ref={text}>
            {lines.map((line, i) => (
              // A line whose highlight starts again is a new element, which is what restarts its animation.
              <span className="dev-line" key={changed.has(i) ? `${i}:${flash!.id}` : i} data-changed={changed.has(i) ? "" : undefined}>
                <span className="dev-line-number" data-n={i + 1} aria-hidden="true" />
                <span className="dev-line-text">
                  {line.map((token, j) => (token.kind === "plain" ? token.text : <span key={j} className={`dev-tok-${token.kind}`}>{token.text}</span>))}
                </span>
              </span>
            ))}
          </code>
        </pre>
      </div>
    </div>
  );
}
