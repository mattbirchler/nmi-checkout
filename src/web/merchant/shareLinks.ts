export const SAME_WIFI = "Scan with a phone on the same Wi-Fi.";
export const THIS_COMPUTER_ONLY = "This code opens on this computer only.";

export type ShareLinks = {
  /** The link shown, copied and opened: the page's own, which is the one that works on this computer. */
  link: string;
  /** What the QR code holds. */
  qrLink: string;
  /** The link for other devices on the network, when it is not the same as `link`. */
  networkLink: string | null;
  /** What is said under the code, or null when it needs nothing said. */
  caption: string | null;
};

const isLoopback = (origin: string) => {
  try {
    const host = new URL(origin).hostname.toLowerCase();
    return host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || /^127\./.test(host);
  } catch { return false; }
};

/** The server's network origin, when it is a plain http(s) origin and nothing more. Anything else is not used. */
const plainOrigin = (text: string | null | undefined): string | null => {
  if (!text) return null;
  try {
    const url = new URL(text);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password && url.origin === text ? url.origin : null;
  } catch { return null; }
};

/**
 * The links in "Get link". A builder opened on this computer has a link a phone cannot use, so its code holds
 * the server's address on the network when there is one. Opened from anywhere else, the page's own link is
 * already the one that works, and it is used throughout.
 */
export function shareLinks(pageOrigin: string, lanOrigin: string | null | undefined, id: string): ShareLinks {
  const link = `${pageOrigin}/c/${id}`;
  if (!isLoopback(pageOrigin)) return { link, qrLink: link, networkLink: null, caption: null };
  const lan = plainOrigin(lanOrigin);
  if (!lan) return { link, qrLink: link, networkLink: null, caption: THIS_COMPUTER_ONLY };
  const networkLink = `${lan}/c/${id}`;
  return { link, qrLink: networkLink, networkLink, caption: SAME_WIFI };
}
