import type { CheckoutConfig } from "../../shared/config";
import { pageColor } from "../checkout/theme";

/** The image types a logo can be. The configuration accepts the same five as data URLs. */
const TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"]);

/** 400 KB. As a data URL that is about 547,000 characters, inside the 700,000 the configuration allows. */
export const LOGO_MAX_BYTES = 400 * 1024;

/** For the file chooser, so it offers images first. Anything else is still refused when it is read. */
export const LOGO_ACCEPT = [...TYPES].join(",");

type LogoFile = { type: string; size: number; arrayBuffer(): Promise<ArrayBuffer> };
export type LogoResult = { ok: true; dataUrl: string } | { ok: false; message: string };

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  // In pieces: one call with every byte as an argument overflows the stack on a large file.
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/**
 * Turns a file the merchant picked into the data URL stored as the checkout's logo. It is read here, in the
 * browser, and travels only inside the checkout's own configuration. A file that cannot be a logo comes back
 * with the reason, worded for the merchant.
 */
export async function readLogoFile(file: LogoFile): Promise<LogoResult> {
  if (!TYPES.has(file.type)) return { ok: false, message: "Use a PNG, JPG, WebP, GIF or SVG image." };
  if (file.size > LOGO_MAX_BYTES) return { ok: false, message: "That image is too large. Use one under 400 KB." };
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return { ok: true, dataUrl: `data:${file.type};base64,${toBase64(bytes)}` };
  } catch {
    return { ok: false, message: "That image could not be read. Try another file." };
  }
}

/* ---------- Whether the logo can be seen ---------- */

/** Under this contrast with what is behind it, a part of a logo is close to invisible. */
const LOGO_CONTRAST_MIN = 1.5;
/** How much of the image must be drawn at all before there is a logo to judge. */
const MIN_DRAWN = 0.02;
/** How much of the image must stand out from what is behind it for the logo to count as visible. */
const MIN_STANDING_OUT = 0.01;
/** The side of the square a logo is drawn into to be sampled. */
const SAMPLE_SIZE = 48;

const channels = (hex: string): [number, number, number] =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

/** Relative luminance of a color given as 0 to 255 channels, as WCAG defines it. */
function luminance(r: number, g: number, b: number): number {
  const linear = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

type Backdrop = Pick<CheckoutConfig["branding"], "theme" | "layout" | "color">;

/**
 * A quiet warning for a logo that all but matches what it will sit on: the brand panel of the split layout,
 * or the page itself. `pixels` are the logo's RGBA bytes, as a canvas gives them. Each pixel is judged as it
 * will look over that backdrop, so a logo's own white ground counts for nothing on a white page and the ink
 * on it decides, while a pale logo on a clear ground has nothing left to see. Null when enough of the logo
 * stands out, when nothing is drawn at all, or when the image could not be read.
 */
export function logoVisibilityNote(pixels: Uint8ClampedArray | null, branding: Backdrop): string | null {
  if (!pixels || pixels.length < 4) return null;
  const onBrand = branding.layout === "split";
  const [br, bg, bb] = channels(onBrand ? branding.color : pageColor(branding.theme));
  const behind = luminance(br, bg, bb);

  const count = pixels.length / 4;
  let drawn = 0, standingOut = 0;
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    const a = pixels[i + 3]! / 255;
    drawn += a;
    // The pixel as it will look: its own color over the backdrop, as far as it is opaque.
    const seen = luminance(
      pixels[i]! * a + br * (1 - a), pixels[i + 1]! * a + bg * (1 - a), pixels[i + 2]! * a + bb * (1 - a),
    );
    const ratio = (Math.max(seen, behind) + 0.05) / (Math.min(seen, behind) + 0.05);
    if (ratio >= LOGO_CONTRAST_MIN) standingOut++;
  }
  if (drawn < count * MIN_DRAWN) return null;
  if (standingOut >= count * MIN_STANDING_OUT) return null;
  return `This logo may be hard to see on ${onBrand ? "your brand color" : `a ${branding.theme} page`}`;
}

/** Reads a logo's pixels by drawing it small. Browser only. Null if the image cannot be drawn or read. */
export function sampleLogo(src: string): Promise<Uint8ClampedArray | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onerror = () => resolve(null);
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = SAMPLE_SIZE;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) return resolve(null);
        // Fitted inside the square, as the checkout fits it inside its box, so its shape does not skew the count.
        const scale = Math.min(SAMPLE_SIZE / image.naturalWidth, SAMPLE_SIZE / image.naturalHeight) || 1;
        const w = image.naturalWidth * scale || SAMPLE_SIZE, h = image.naturalHeight * scale || SAMPLE_SIZE;
        context.drawImage(image, (SAMPLE_SIZE - w) / 2, (SAMPLE_SIZE - h) / 2, w, h);
        resolve(context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data);
      } catch {
        // A logo given by address from another site cannot be read back. It simply gets no hint.
        resolve(null);
      }
    };
    image.src = src;
  });
}
