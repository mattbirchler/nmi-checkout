import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { CheckoutConfig } from "../../shared/config";
import { toPublicCheckout, type SavedCard } from "../../shared/public";
import { CheckoutPage } from "../checkout/CheckoutPage";
import { frameFor, type PreviewDevice } from "./previewFrame";

type Props = {
  /** The last valid configuration of the checkout to show. Left out when `children` is the page. */
  config?: CheckoutConfig;
  id: string;
  device: PreviewDevice;
  /** The card a returning customer would be offered, when the checkout names one. The vault ID itself never comes here. */
  savedCard?: SavedCard | null;
  /** The most a credit card could be surcharged, as "3.00", when a customer of this checkout would be told so. */
  surchargePercent?: string | null;
  /** What the address bar shows after the host. Left out, the checkout's own address. */
  address?: string;
  /** Another page to show in the frame, in place of the checkout. `watch` is whatever it is drawn from. */
  children?: ReactNode;
  watch?: unknown;
};

/** How long the frame takes to change shape. The stylesheet's transition uses the same figure. */
const RESHAPE_MS = 420;
/** How much of the page must be out of sight below before the preview says there is more. */
const MORE_BELOW_PX = 24;

type Box = { width: number; height: number };

const LockIcon = () => (
  <svg viewBox="0 0 12 12" fill="none" aria-hidden="true">
    <rect x="2.25" y="5.25" width="7.5" height="5" rx="1.25" fill="currentColor" />
    <path d="M4 5.25V4a2 2 0 014 0v1.25" stroke="currentColor" strokeWidth="1.25" />
  </svg>
);

const MoreIcon = () => (
  <svg viewBox="0 0 12 12" fill="none" aria-hidden="true">
    <path d="M6 2v7.5M2.75 6.5L6 9.75 9.25 6.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/**
 * The real checkout page, in a browser window or a phone. The page stays mounted while the configuration
 * and the device change, so anything typed into it while exploring is kept.
 */
export function Preview({ config, id, device, savedCard = null, surchargePercent = null, address, children, watch }: Props) {
  const pane = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  // With a rate, the page shows what a customer sees before a card is entered. A preview never asks for a quote.
  const checkout = useMemo(
    () => config ? toPublicCheckout(id, config, "preview", savedCard, surchargePercent === null ? null : { displayPercent: surchargePercent }) : null,
    [id, config, savedCard, surchargePercent],
  );

  useLayoutEffect(() => {
    const el = pane.current!;
    const measure = () => setBox((old) => (
      old && old.width === el.clientWidth && old.height === el.clientHeight ? old : { width: el.clientWidth, height: el.clientHeight }
    ));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // The frame eases between the two devices, and only then: following a window resize it must not lag.
  const [shown, setShown] = useState(device);
  const [reshaping, setReshaping] = useState(false);
  if (shown !== device) {
    setShown(device);
    setReshaping(true);
  }
  useEffect(() => {
    if (!reshaping) return;
    const timer = setTimeout(() => setReshaping(false), RESHAPE_MS + 80);
    return () => clearTimeout(timer);
  }, [reshaping, shown]);

  // The page scrolls inside the frame with no scrollbar, so the frame says when there is more below.
  const screen = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = screen.current;
    if (!el) return;
    const check = () => setMore(el.scrollHeight - el.scrollTop - el.clientHeight > MORE_BELOW_PX);
    check();
    el.addEventListener("scroll", check, { passive: true });
    // The frame changes size with the window, and the page inside it once its fonts and card fields arrive.
    const observer = new ResizeObserver(check);
    observer.observe(el);
    for (const child of Array.from(el.children)) observer.observe(child);
    return () => { el.removeEventListener("scroll", check); observer.disconnect(); };
    // Looked at again whenever the page could have grown or shrunk: an edit, the other device, a reshaped frame.
  }, [box, config, watch, device, reshaping]);

  const frame = box ? frameFor(device, box) : null;
  const style = frame && {
    width: frame.width,
    height: frame.height,
    top: frame.top,
    transform: `translateX(-50%) scale(${frame.scale})`,
    // The window's own trim is drawn at the same size on screen however far the page inside is scaled down.
    "--unit": `${1 / frame.scale}px`,
  } as CSSProperties;

  return (
    <section className="preview" ref={pane} aria-label="Preview" data-device={device}>
      {style ? (
        <div className="preview-frame" style={style} data-reshaping={reshaping ? "" : undefined}>
          <div className="preview-chrome" aria-hidden="true">
            <span className="preview-dots"><i /><i /><i /></span>
            <span className="preview-address">
              <LockIcon />
              <span className="preview-address-text">{location.host}{address ?? `/c/${id}`}</span>
            </span>
          </div>
          <div className="preview-screen" ref={screen}>
            {/* The page decides which card is selected when it opens, so a saved card arriving or leaving opens it afresh. */}
            {children ?? (checkout ? <CheckoutPage key={savedCard ? "returning" : "new"} checkout={checkout} preview /> : null)}
          </div>
          <div className="preview-home" aria-hidden="true" />
        </div>
      ) : null}
      {/*
        Under the frame, on the canvas, so it never covers the page. For the pointer only: the keyboard reaches
        the rest of the page by moving through it.
      */}
      {frame ? (
        <button
          type="button" className="preview-more" aria-hidden="true" tabIndex={-1} data-shown={more ? "" : undefined}
          style={{ top: frame.top + frame.height * frame.scale + 5 }}
          onClick={() => {
            const el = screen.current;
            const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
            el?.scrollBy({ top: el.clientHeight * 0.8, behavior: calm ? "auto" : "smooth" });
          }}
        >
          <MoreIcon />More below
        </button>
      ) : null}
    </section>
  );
}
