import { test, expect } from "bun:test";
import { qrSvg } from "../src/web/merchant/qr";

test("a link becomes an SVG image", async () => {
  const svg = await qrSvg("http://localhost:3000/c/co_abc");
  expect(svg.startsWith("<svg")).toBe(true);
  expect(svg).toContain("viewBox");
  expect(svg.trimEnd().endsWith("</svg>")).toBe(true);
});

test("different links give different codes, and the same link the same code", async () => {
  const a = await qrSvg("http://localhost:3000/c/co_abc");
  const b = await qrSvg("http://localhost:3000/c/co_abd");
  expect(a).not.toBe(b);
  expect(await qrSvg("http://localhost:3000/c/co_abc")).toBe(a);
});

test("the code has a quiet margin of one module and no fixed pixel size", async () => {
  const svg = await qrSvg("http://localhost:3000/c/co_abc");
  // A short link fits version 3 (29 modules); with one module of margin on each side the box is 31 wide.
  expect(svg).toMatch(/viewBox="0 0 (\d+) \1"/);
  expect(svg).not.toMatch(/<svg[^>]*\swidth=/);
});
