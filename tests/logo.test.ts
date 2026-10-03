import { test, expect } from "bun:test";
import { parseConfig } from "../src/shared/config";
import { averageColor, LOGO_MAX_BYTES, logoVisibilityNote, readLogoFile } from "../src/web/merchant/logo";

const file = (type: string, bytes: Uint8Array | number) => {
  const data = typeof bytes === "number" ? new Uint8Array(bytes) : bytes;
  return { type, size: data.byteLength, arrayBuffer: async () => data.buffer as ArrayBuffer };
};

test("an image becomes a data URL of its bytes", async () => {
  const r = await readLogoFile(file("image/png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00])));
  expect(r).toEqual({ ok: true, dataUrl: "data:image/png;base64,iVBOR/8A" });
});

test("every accepted type is read, and the configuration takes the result", async () => {
  for (const type of ["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"]) {
    const r = await readLogoFile(file(type, new Uint8Array([1, 2, 3])));
    expect(r).toEqual({ ok: true, dataUrl: `data:${type};base64,AQID` });
    if (r.ok) expect(parseConfig({ name: "x", charge: { type: "fixed", amount: 100 }, branding: { logo: r.dataUrl } }).ok).toBe(true);
  }
});

test("a file over 400 KB is refused without being read", async () => {
  let read = false;
  const big = { type: "image/png", size: LOGO_MAX_BYTES + 1, arrayBuffer: async () => { read = true; return new ArrayBuffer(0); } };
  expect(await readLogoFile(big)).toEqual({ ok: false, message: "That image is too large. Use one under 400 KB." });
  expect(read).toBe(false);
});

test("a file of exactly 400 KB is read, and fits in the configuration", async () => {
  const r = await readLogoFile(file("image/png", LOGO_MAX_BYTES));
  expect(r.ok).toBe(true);
  if (r.ok) expect(parseConfig({ name: "x", charge: { type: "fixed", amount: 100 }, branding: { logo: r.dataUrl } }).ok).toBe(true);
});

test("anything that is not one of the image types is refused", async () => {
  const refused = { ok: false, message: "Use a PNG, JPG, WebP, GIF or SVG image." } as const;
  for (const type of ["text/plain", "text/html", "application/pdf", "image/bmp", "image/tiff", ""])
    expect(await readLogoFile(file(type, 10))).toEqual(refused);
  // The type is refused before the size, so a large text file is told what to use instead.
  expect(await readLogoFile(file("text/plain", LOGO_MAX_BYTES + 1))).toEqual(refused);
});

test("a file that cannot be read is refused, not thrown", async () => {
  const broken = { type: "image/png", size: 10, arrayBuffer: async (): Promise<ArrayBuffer> => { throw new Error("gone"); } };
  expect(await readLogoFile(broken)).toEqual({ ok: false, message: "That image could not be read. Try another file." });
});

test("a white logo on a light page gets a hint, and a dark one does not", () => {
  const light = { theme: "light", layout: "centered", color: "#0B5FFF" } as const;
  expect(logoVisibilityNote("#FFFFFF", light)).toBe("This logo may be hard to see on a light page");
  expect(logoVisibilityNote("#F4F4F0", light)).toBe("This logo may be hard to see on a light page");
  expect(logoVisibilityNote("#1B2A4A", light)).toBeNull();
});

test("a dark logo on a dark page gets a hint, and a white one does not", () => {
  const dark = { theme: "dark", layout: "compact", color: "#F2B705" } as const;
  expect(logoVisibilityNote("#101216", dark)).toBe("This logo may be hard to see on a dark page");
  expect(logoVisibilityNote("#FFFFFF", dark)).toBeNull();
});

test("in the split layout the logo sits on the brand color, so that is what it is compared with", () => {
  const split = { theme: "light", layout: "split", color: "#1F4D3A" } as const;
  expect(logoVisibilityNote("#FFFFFF", split)).toBeNull();
  expect(logoVisibilityNote("#1F4D3A", split)).toBe("This logo may be hard to see on your brand color");
  expect(logoVisibilityNote("#FFFFFF", { ...split, color: "#FFFFFF" })).toBe("This logo may be hard to see on your brand color");
});

test("a logo whose color could not be read gets no hint", () => {
  expect(logoVisibilityNote(null, { theme: "light", layout: "centered", color: "#0B5FFF" })).toBeNull();
});

test("the average color of pixels ignores the transparent ones", () => {
  // Two opaque white pixels, one transparent black pixel, one half transparent white pixel.
  const pixels = new Uint8ClampedArray([255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 0, 0, 255, 255, 255, 128]);
  expect(averageColor(pixels)).toBe("#FFFFFF");
  expect(averageColor(new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]))).toBe("#808080");
});

test("an image that is all but transparent has no average color", () => {
  expect(averageColor(new Uint8ClampedArray([255, 255, 255, 0, 0, 0, 0, 3]))).toBeNull();
});
