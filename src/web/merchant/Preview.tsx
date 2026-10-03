import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { CheckoutConfig } from "../../shared/config";
import { toPublicCheckout } from "../../shared/public";
import { CheckoutPage } from "../checkout/CheckoutPage";

export type PreviewDevice = "desktop" | "phone";

type Props = {
  /** The last valid configuration. */
  config: CheckoutConfig;
  id: string;
  device: PreviewDevice;
};

/** The width the checkout is laid out at in the desktop frame, which is then scaled to fit the pane. */
const DESKTOP_WIDTH = 1280;
const PHONE_WIDTH = 390;
/** The phone's body around its screen. */
const PHONE_BEZEL = 10;
const PHONE_HEIGHT = 844;
/** How long the frame takes to change shape. The stylesheet's transition uses the same figure. */
const RESHAPE_MS = 420;

type Box = { width: number; height: number };
type Frame = { width: number; height: number; scale: number; top: number };

/** Where the frame sits and how big it is, for a pane of this size. */
function frameFor(device: PreviewDevice, pane: Box): Frame {
  const margin = pane.width < 760 ? 24 : 40;
  const marginTop = 32;
  const availableWidth = Math.max(pane.width - 2 * margin, 200);
  const availableHeight = Math.max(pane.height - 2 * marginTop, 240);

  if (device === "phone") {
    const height = Math.min(PHONE_HEIGHT + 2 * PHONE_BEZEL, availableHeight);
    return { width: PHONE_WIDTH + 2 * PHONE_BEZEL, height, scale: 1, top: marginTop + (availableHeight - height) / 2 };
  }
  const scale = Math.min(1, availableWidth / DESKTOP_WIDTH);
  return { width: DESKTOP_WIDTH, height: availableHeight / scale, scale, top: marginTop };
}

const LockIcon = () => (
  <svg viewBox="0 0 12 12" fill="none" aria-hidden="true">
    <rect x="2.25" y="5.25" width="7.5" height="5" rx="1.25" fill="currentColor" />
    <path d="M4 5.25V4a2 2 0 014 0v1.25" stroke="currentColor" strokeWidth="1.25" />
  </svg>
);

/**
 * The real checkout page, in a browser window or a phone. The page stays mounted while the configuration
 * and the device change, so anything typed into it while exploring is kept.
 */
export function Preview({ config, id, device }: Props) {
  const pane = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const checkout = useMemo(() => toPublicCheckout(id, config, "preview", null), [id, config]);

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
              <span className="preview-address-text">{location.host}/c/{id}</span>
            </span>
          </div>
          <div className="preview-screen">
            <CheckoutPage checkout={checkout} preview />
          </div>
          <div className="preview-home" aria-hidden="true" />
        </div>
      ) : null}
    </section>
  );
}
