import { test, expect } from "bun:test";
import { collectStyle } from "../src/web/checkout/collectStyle";
import { themeVars } from "../src/web/checkout/theme";

test("maps theme variables to Collect.js CSS using only allowed properties", () => {
  const s = collectStyle(themeVars({ logo: null, color: "#0B5FFF", font: "DM Sans", corners: "rounded", theme: "dark", layout: "split" }));
  expect(s.googleFont).toBe("DM Sans:400,500");
  expect(s.customCss).toMatchObject({ color: "#F2F4F7", "background-color": "transparent", "font-size": "15px", height: "42px" });
  expect(s.customCss["font-family"]).toContain("DM Sans");
  expect(s.placeholderCss.color).toBe("#9AA4B2");
  expect(s.invalidCss.color).toBe("#FF7A6E");
  const allowed = /^(color|background-color|font-family|font-size|font-weight|line-height|letter-spacing|padding|height|border-width|border-style|outline-style)$/;
  for (const css of [s.customCss, s.focusCss, s.invalidCss, s.placeholderCss]) {
    for (const k of Object.keys(css)) expect(k).toMatch(allowed);
  }
});

test("a font name with a digit, which Collect.js rejects, never reaches the card fields", () => {
  const s = collectStyle(themeVars({ logo: null, color: "#0B5FFF", font: "Source Serif 4", corners: "rounded", theme: "light", layout: "split" }));
  expect(s.customCss["font-family"]).toBe('"Source Serif Pro", Georgia, serif');
  expect(s.googleFont).toBe("Source Serif Pro:400,500");
  const unknown = collectStyle({ ...themeVars({ logo: null, color: "#0B5FFF", font: "Inter", corners: "rounded", theme: "light", layout: "split" }), "--font": '"Font 9", system-ui, sans-serif' });
  expect(unknown.customCss["font-family"]).toBe("system-ui, sans-serif");
  expect(unknown.googleFont).toBe("");
});
