import { test, expect } from "bun:test";
import { themeVars, readableOn, googleFontUrl } from "../src/web/checkout/theme";

const branding = { logo: null, color: "#0B5FFF", font: "Inter", corners: "rounded", theme: "light", layout: "split" } as const;

test("text color on the brand color stays readable", () => {
  expect(readableOn("#0B5FFF")).toBe("#FFFFFF");
  expect(readableOn("#FFE066")).toBe("#111111");
  expect(readableOn("#000000")).toBe("#FFFFFF");
  expect(readableOn("#FFFFFF")).toBe("#111111");
});

test("theme variables", () => {
  const v = themeVars(branding);
  expect(v["--brand"]).toBe("#0B5FFF");
  expect(v["--on-brand"]).toBe("#FFFFFF");
  expect(v["--radius"]).toBe("8px");
  expect(v["--font"]).toContain("Inter");
  expect(themeVars({ ...branding, corners: "sharp" })["--radius"]).toBe("2px");
  expect(themeVars({ ...branding, corners: "pill" })["--radius"]).toBe("14px");
  expect(themeVars({ ...branding, corners: "pill" })["--radius-button"]).toBe("999px");
  expect(themeVars({ ...branding, theme: "dark" })["--bg"]).not.toBe(v["--bg"]);
});

test("google font url encodes the family", () => {
  expect(googleFontUrl("Source Serif 4")).toBe("https://fonts.googleapis.com/css2?family=Source+Serif+4:wght@400;500;600&display=swap");
});

test("a brand color close to the page color gets an edge, others do not", () => {
  expect(themeVars(branding)["--brand-edge"]).toBeUndefined();
  expect(themeVars({ ...branding, color: "#FFE066" })["--brand-edge"]).toContain("--on-brand");
  expect(themeVars({ ...branding, color: "#FFE066", theme: "dark" })["--brand-edge"]).toBeUndefined();
  expect(themeVars({ ...branding, color: "#1F4D3A", theme: "dark" })["--brand-edge"]).toContain("--on-brand");
  expect(themeVars({ ...branding, color: "#1F4D3A" })["--brand-edge"]).toBeUndefined();
});
