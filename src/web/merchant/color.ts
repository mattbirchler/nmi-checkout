import type { CheckoutConfig } from "../../shared/config";
import { BRAND_CONTRAST_MIN, contrast, pageColor } from "../checkout/theme";

/** A typed color as the configuration stores it, "#0F62FE", or null while the text is not a color. */
export function readHex(text: string): string | null {
  const digits = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim())?.[1];
  if (!digits) return null;
  const six = digits.length === 3 ? [...digits].map((d) => d + d).join("") : digits;
  return `#${six.toUpperCase()}`;
}

/** True while what is typed could still become a color with more typing: "#0F6" yes, "red" no. */
export const couldBecomeHex = (text: string): boolean => /^#?[0-9a-f]{0,6}$/i.test(text.trim());

/**
 * What to tell a merchant whose brand color is close to the color of the page, or null when it stands out.
 * It is advice, not a refusal: the checkout outlines its buttons at the same threshold, so they stay usable.
 */
export function contrastNote(color: string, theme: CheckoutConfig["branding"]["theme"]): string | null {
  if (contrast(color, pageColor(theme)) >= BRAND_CONTRAST_MIN) return null;
  return theme === "dark"
    ? "This color is faint on a dark page. Buttons get an outline so they stay visible, but a lighter shade will stand out more."
    : "This color is faint on a light page. Buttons get an outline so they stay visible, but a darker shade will stand out more.";
}
