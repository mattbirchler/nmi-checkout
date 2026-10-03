import { toString } from "qrcode";

/**
 * A QR code for a link, as SVG markup: sharp at any size, with one module of quiet space around it. The
 * markup has a viewBox and no size of its own, so the element it is put in decides how big it is drawn.
 */
export function qrSvg(text: string): Promise<string> {
  return toString(text, { type: "svg", margin: 1 });
}
