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

const SERIF = new Set(["Source Serif 4"]);
const RADIUS = { sharp: "2px", rounded: "8px", pill: "14px" } as const;
const LIGHT = { "--bg": "#FFFFFF", "--surface": "#F6F7F9", "--text": "#111418", "--muted": "#5E6772", "--border": "#D9DEE5", "--danger": "#C4281C" };
const DARK = { "--bg": "#0F1216", "--surface": "#171B21", "--text": "#F2F4F7", "--muted": "#9AA4B2", "--border": "#2B323C", "--danger": "#FF7A6E" };

export function themeVars(b: Branding): Record<string, string> {
  return {
    ...(b.theme === "dark" ? DARK : LIGHT),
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
