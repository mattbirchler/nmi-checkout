/**
 * What a merchant typed as a link, tidied once they leave the box: "example.com/terms" becomes
 * "https://example.com/terms". Text that names any other scheme, or that is not an address at all, is left
 * as it is, so the configuration's validation refuses it and says why.
 */
export function completeLinkUrl(text: string): string {
  const typed = text.trim();
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(typed);
  const looksLikeAddress = /^[^\s/:]+\.[^\s/:.]{2,}(\/\S*)?$/.test(typed);
  return !hasScheme && looksLikeAddress ? `https://${typed}` : typed;
}
