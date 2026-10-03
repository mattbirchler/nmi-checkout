import { test, expect } from "bun:test";
import { parseConfig } from "../src/shared/config";
import { LOGO_MAX_BYTES, logoVisibilityNote, readLogoFile } from "../src/web/merchant/logo";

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

/** A square image of RGBA pixels: `ground` everywhere, with `ink` over the given share of it. */
function image(ground: [number, number, number, number], ink?: [number, number, number, number], share = 0): Uint8ClampedArray {
  const count = 48 * 48;
  const pixels = new Uint8ClampedArray(count * 4);
  for (let i = 0; i < count; i++) pixels.set(ink && i < count * share ? ink : ground, i * 4);
  return pixels;
}
const CLEAR: [number, number, number, number] = [0, 0, 0, 0];
const WHITE: [number, number, number, number] = [255, 255, 255, 255];
const NEAR_WHITE: [number, number, number, number] = [244, 244, 240, 255];
const INK: [number, number, number, number] = [20, 23, 26, 255];
const GREEN: [number, number, number, number] = [31, 77, 58, 255];
const light = { theme: "light", layout: "centered", color: "#0B5FFF" } as const;
const dark = { theme: "dark", layout: "compact", color: "#F2B705" } as const;
const split = { theme: "light", layout: "split", color: "#1F4D3A" } as const;

test("a white or very light logo on a clear ground gets a hint on a light page", () => {
  expect(logoVisibilityNote(image(CLEAR, WHITE, 0.2), light)).toBe("This logo may be hard to see on a light page");
  expect(logoVisibilityNote(image(CLEAR, NEAR_WHITE, 0.2), light)).toBe("This logo may be hard to see on a light page");
});

test("a dark logo on a light page gets none", () => {
  expect(logoVisibilityNote(image(CLEAR, INK, 0.2), light)).toBeNull();
});

test("a logo with its own white ground and a little dark ink can be seen, so it gets none", () => {
  expect(logoVisibilityNote(image(WHITE, INK, 0.04), light)).toBeNull();
});

test("a logo with a white ground and ink almost as pale gets the hint", () => {
  expect(logoVisibilityNote(image(WHITE, NEAR_WHITE, 0.3), light)).toBe("This logo may be hard to see on a light page");
});

test("on a dark page it is the dark logo that gets the hint", () => {
  expect(logoVisibilityNote(image(CLEAR, [16, 18, 22, 255], 0.2), dark)).toBe("This logo may be hard to see on a dark page");
  expect(logoVisibilityNote(image(CLEAR, WHITE, 0.2), dark)).toBeNull();
  // Its own white ground stands out from a dark page, whatever is drawn on it.
  expect(logoVisibilityNote(image(WHITE, NEAR_WHITE, 0.3), dark)).toBeNull();
});

test("in the split layout the logo sits on the brand color, so that is what it is compared with", () => {
  expect(logoVisibilityNote(image(CLEAR, WHITE, 0.2), split)).toBeNull();
  expect(logoVisibilityNote(image(CLEAR, GREEN, 0.2), split)).toBe("This logo may be hard to see on your brand color");
  expect(logoVisibilityNote(image(CLEAR, WHITE, 0.2), { ...split, color: "#FFFFFF" })).toBe("This logo may be hard to see on your brand color");
});

test("half transparent ink is judged as it will look over the page", () => {
  // Dark ink at 16% over white is a pale gray.
  expect(logoVisibilityNote(image(CLEAR, [20, 23, 26, 40], 0.3), light)).toBe("This logo may be hard to see on a light page");
  expect(logoVisibilityNote(image(CLEAR, [20, 23, 26, 200], 0.3), light)).toBeNull();
});

test("an image with nothing drawn in it, or one that could not be read, gets no hint", () => {
  expect(logoVisibilityNote(image(CLEAR), light)).toBeNull();
  expect(logoVisibilityNote(null, light)).toBeNull();
});
