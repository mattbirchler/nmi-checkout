import type { PublicCheckout } from "../../shared/public";

type Branding = PublicCheckout["branding"];

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function readableOn(hex: string): "#FFFFFF" | "#111111" {
  const l = luminance(hex);
  const withWhite = 1.05 / (l + 0.05);
  const withDark = (l + 0.05) / (luminance("#111111") + 0.05);
  return withWhite >= withDark ? "#FFFFFF" : "#111111";
}

/** The WCAG contrast ratio of two colors, from 1 (the same) to 21 (black on white). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const SERIF = new Set(["Source Serif 4"]);
const RADIUS = { sharp: "2px", rounded: "8px", pill: "14px" } as const;
const LIGHT = { "--bg": "#FFFFFF", "--surface": "#F6F7F9", "--text": "#111418", "--muted": "#5E6772", "--border": "#D9DEE5", "--danger": "#C4281C" };
const DARK = { "--bg": "#0F1216", "--surface": "#171B21", "--text": "#F2F4F7", "--muted": "#9AA4B2", "--border": "#2B323C", "--danger": "#FF7A6E" };

/** Below this ratio against the page, the brand color is too close to it to read as a button on its own. */
export const BRAND_CONTRAST_MIN = 3;

/** The color of the page itself in each appearance. */
export const pageColor = (theme: Branding["theme"]): string => (theme === "dark" ? DARK : LIGHT)["--bg"];

export function themeVars(b: Branding): Record<string, string> {
  const base = b.theme === "dark" ? DARK : LIGHT;
  return {
    ...base,
    // A brand color close to the page color needs an edge to read as a button. Other brands keep the stylesheet's default.
    ...(contrast(b.color, base["--bg"]) < BRAND_CONTRAST_MIN ? { "--brand-edge": "color-mix(in oklab, var(--on-brand) 45%, var(--brand))" } : {}),
    "--brand": b.color,
    "--on-brand": readableOn(b.color),
    "--radius": RADIUS[b.corners],
    "--radius-button": b.corners === "pill" ? "999px" : RADIUS[b.corners],
    "--font": `"${b.font}", ${SERIF.has(b.font) ? "Georgia, serif" : "system-ui, sans-serif"}`,
  };
}

export function googleFontUrl(font: string): string {
  return `https://fonts.googleapis.com/css2?family=${font.replace(/ /g, "+")}:wght@400;500;600&display=swap`;
}
