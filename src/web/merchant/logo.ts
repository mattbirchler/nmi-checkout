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
