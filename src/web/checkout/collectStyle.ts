// Collect.js discards a font-family value that contains a digit and leaves the field in Arial.
// "Source Serif 4" is the one configured font it affects; Google still serves the same typeface
// under its earlier name, so the card fields use that.
const IFRAME_FONT: Record<string, string> = { "Source Serif 4": "Source Serif Pro" };

export function collectStyle(vars: Record<string, string>) {
  const family = vars["--font"]!;
  const name = family.match(/^"([^"]+)"/)?.[1] ?? "Inter";
  const fallback = family.replace(/^"[^"]+",\s*/, "");
  const webFont = IFRAME_FONT[name] ?? name;
  // Any other name Collect.js would reject falls back to the system stack, which matches the page's own fallback.
  const usable = !/\d/.test(webFont);
  return {
    googleFont: usable ? `${webFont}:400,500` : "",
    customCss: {
      color: vars["--text"]!,
      "background-color": "transparent",
      "font-family": usable ? `"${webFont}", ${fallback}` : fallback,
      "font-size": "15px",
      "line-height": "20px",
      height: "42px",
      padding: "0 12px",
      "border-width": "0",
      "border-style": "none",
      "outline-style": "none",
    },
    focusCss: { "outline-style": "none" },
    invalidCss: { color: vars["--danger"]! },
    placeholderCss: { color: vars["--muted"]! },
  };
}
