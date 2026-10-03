import type { CheckoutConfig } from "../../shared/config";
import { contrast, pageColor } from "../checkout/theme";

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

/** How much of the image must be there at all before its color means anything. */
const MIN_COVERAGE = 0.02;
/** Under this contrast with what is behind it, a logo is close to invisible. */
const LOGO_CONTRAST_MIN = 1.5;

const hexByte = (n: number) => Math.round(n).toString(16).padStart(2, "0").toUpperCase();

/**
 * The average color of an image's pixels (RGBA bytes, as a canvas gives them), each weighted by how opaque
 * it is. Null when next to nothing is drawn: a blank image has no color to speak of.
 */
export function averageColor(pixels: Uint8ClampedArray): string | null {
  let r = 0, g = 0, b = 0, weight = 0;
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    const a = pixels[i + 3]! / 255;
    r += pixels[i]! * a;
    g += pixels[i + 1]! * a;
    b += pixels[i + 2]! * a;
    weight += a;
  }
  if (weight < (pixels.length / 4) * MIN_COVERAGE) return null;
  return `#${hexByte(r / weight)}${hexByte(g / weight)}${hexByte(b / weight)}`;
}

type Backdrop = Pick<CheckoutConfig["branding"], "theme" | "layout" | "color">;

/**
 * A quiet warning for a logo that all but matches what it will sit on: the brand panel of the split layout,
 * or the page itself. Null when the logo stands out, or when its color could not be read.
 */
export function logoVisibilityNote(average: string | null, branding: Backdrop): string | null {
  if (!average) return null;
  const onBrand = branding.layout === "split";
  const behind = onBrand ? branding.color : pageColor(branding.theme);
  if (contrast(average, behind) >= LOGO_CONTRAST_MIN) return null;
  return `This logo may be hard to see on ${onBrand ? "your brand color" : `a ${branding.theme} page`}`;
}

/** Reads a logo's average color by drawing it small. Browser only. Null if the image cannot be drawn or read. */
export function sampleLogoColor(src: string): Promise<string | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onerror = () => resolve(null);
    image.onload = () => {
      try {
        const size = 48;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) return resolve(null);
        context.drawImage(image, 0, 0, size, size);
        resolve(averageColor(context.getImageData(0, 0, size, size).data));
      } catch {
        // A logo given by address from another site cannot be read back. It simply gets no hint.
        resolve(null);
      }
    };
    image.src = src;
  });
}
