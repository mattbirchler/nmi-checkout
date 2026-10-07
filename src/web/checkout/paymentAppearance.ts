import type { Appearance } from "@nmipayments/nmi-pay-react";
import type { PublicCheckout } from "../../shared/public";
import { themeVars } from "./theme";

type Branding = PublicCheckout["branding"];

const RADIUS: Record<Branding["corners"], NonNullable<Appearance["radiusSize"]>> = { sharp: "none", rounded: "default", pill: "larger" };

/**
  The checkout's branding as NMI's Payment Component takes it. The component draws the card fields and the
  wallet buttons itself, so the page's colors, corners and typeface are handed over for it to match: the brand
  color on what is focused or selected, the page's own surface, text and border everywhere else.
*/
export function paymentAppearance(branding: Branding): Appearance {
  const v = themeVars(branding);
  const pair = (fill: string, text: string) => ({ default: fill, foreground: text, 100: fill, 200: fill });
  return {
    theme: branding.theme,
    radiusSize: RADIUS[branding.corners],
    customTheme: {
      // The component sits in the form's own column, flush with the fields around it.
      layout: { spacing: { padding: "0px" } } as NonNullable<NonNullable<Appearance["customTheme"]>["layout"]>,
      colors: {
        background: v["--bg"]!, foreground: v["--text"]!, border: v["--border"]!, input: v["--bg"]!,
        primary: pair(v["--brand"]!, v["--on-brand"]!),
        danger: pair(v["--danger"]!, "#FFFFFF"),
        content1: pair(v["--bg"]!, v["--text"]!),
        content2: pair(v["--surface"]!, v["--text"]!),
        default: pair(v["--muted"]!, v["--bg"]!),
      } as NonNullable<NonNullable<Appearance["customTheme"]>["colors"]>,
      typography: { font: { sans: v["--font"]!, mono: "ui-monospace, Menlo, monospace" } } as NonNullable<NonNullable<Appearance["customTheme"]>["typography"]>,
    },
  };
}
