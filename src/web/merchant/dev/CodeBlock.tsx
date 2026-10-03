import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { copyText } from "../copyText";
import { scrollForChange } from "./changeScroll";
import { tokenize, type Language } from "./highlight";

const icon = { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", "aria-hidden": true } as const;
const stroke = { stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const CopyIcon = () => <svg {...icon}><rect x="5.75" y="5.75" width="7.5" height="7.5" rx="1.75" {...stroke} /><path d="M10.25 5.5V4.5a1.75 1.75 0 00-1.75-1.75h-4A1.75 1.75 0 002.75 4.5v4a1.75 1.75 0 001.75 1.75h1" {...stroke} /></svg>;
const FailedIcon = () => <svg {...icon}><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" {...stroke} /></svg>;
const CheckIcon = () => <svg {...icon}><path d="M3.5 8.5l3 3 6-6.5" {...stroke} strokeWidth={1.75} /></svg>;

/** How long a copy button says "Copied", or that it could not. */
const COPIED_MS = 1500;

/**
 * Copies `text` and says so for a moment. When it cannot be copied the button says that instead, and what
 * `fallback` returns (when there is one) is selected, ready for the merchant's own copy.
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
    if (await copyText(text)) return setCopied("yes");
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

  return (
    <>
      <button type="button" className={className} data-copied={copied === "no" ? undefined : copied} onClick={copy}>
        {copied === "failed" ? (
          <span className="dev-copy-label"><FailedIcon />Couldn't copy</span>
        ) : (
          <>
            {/* Both labels share one cell, so the button is as wide as the longer and does not move when they swap. */}
            <span className="dev-copy-label" aria-hidden={copied === "yes"}><CopyIcon />{label}</span>
            <span className="dev-copy-label" aria-hidden={copied !== "yes"}><CheckIcon />Copied</span>
          </>
        )}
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

  // A change the block is not showing all of is brought into view, inside the block only and at once, so the
  // lines are in place while their mark is at full strength. Only this element's own scroll offset is set: the
  // pane, the page and the focus stay where they are.
  useLayoutEffect(() => {
    const box = scroller.current;
    const line = box?.querySelector<HTMLElement>("[data-changed]");
    if (!flash?.lines.length || !box || !line) return;
    const first = Math.min(...flash.lines), last = Math.max(...flash.lines);
    const lineHeight = line.offsetHeight;
    // `line` is the first changed line, so what is above line 0 is its offset less the lines before it.
    box.scrollTop = scrollForChange({
      lineHeight, padTop: line.offsetTop - first * lineHeight, viewHeight: box.clientHeight, scrollTop: box.scrollTop, first, last,
    });
  }, [flash]);

  // Lines are never wrapped, so the block says when there is more of one to the right.
  const [more, setMore] = useState(false);
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const check = () => setMore(box.scrollWidth - box.clientWidth - box.scrollLeft > 1);
    check();
    box.addEventListener("scroll", check, { passive: true });
    const observer = new ResizeObserver(check);
    observer.observe(box);
    if (box.firstElementChild) observer.observe(box.firstElementChild);
    return () => { box.removeEventListener("scroll", check); observer.disconnect(); };
  }, []);

  return (
    <div className="dev-code" data-size={size}>
      <div className="dev-code-head">
        {header}
        <CopyButton text={code} label="Copy" className="dev-copy" fallback={() => text.current} />
      </div>
      <div className="dev-code-body" data-more={more ? "" : undefined}>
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
                  {/* A real line end, so text selected by hand copies as the Copy button copies it, blank lines included. */}
                  {"\n"}
                </span>
              </span>
            ))}
          </code>
        </pre>
      </div>
      </div>
    </div>
  );
}
