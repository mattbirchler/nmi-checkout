import { useEffect } from "react";
import { googleFontUrl } from "./theme";

/**
 * Loads a merchant font from Google Fonts. A font that already has a stylesheet on the page is not added
 * again, and a stylesheet stays once added: another page or preview may be using it.
 */
export function useGoogleFont(font: string | undefined) {
  useEffect(() => {
    if (!font) return;
    const href = googleFontUrl(font);
    const loaded = Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'))
      .some((link) => link.getAttribute("href") === href);
    if (loaded) return;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    document.head.appendChild(link);
  }, [font]);
}
