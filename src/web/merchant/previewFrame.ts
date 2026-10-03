export type PreviewDevice = "desktop" | "phone";

/** The width the checkout is laid out at in the desktop frame, which is then scaled to fit the pane. */
export const DESKTOP_WIDTH = 1280;
export const PHONE_WIDTH = 390;
/** The phone's body around its screen. */
export const PHONE_BEZEL = 10;
const PHONE_HEIGHT = 844;
const MARGIN_TOP = 32;
/** The editor beside the preview, as the stylesheet lays it out: 400px, or 320px in a narrow window. */
const editorWidth = (windowWidth: number) => (windowWidth <= 960 ? 320 : 400);
/** Around half size and below, the desktop preview's text is too small to read, and the phone says more. */
const READABLE_SCALE = 0.55;

type Box = { width: number; height: number };
export type Frame = { width: number; height: number; scale: number; top: number };

const marginFor = (paneWidth: number) => (paneWidth < 760 ? 24 : 40);

/** How far the desktop window is scaled down to fit a pane of this width. Never above 1. */
export function desktopScale(paneWidth: number): number {
  return Math.min(1, Math.max(paneWidth - 2 * marginFor(paneWidth), 200) / DESKTOP_WIDTH);
}

/** The preview a builder opens with in a window this wide: the desktop page where it can be read, else the phone. */
export function defaultDevice(windowWidth: number): PreviewDevice {
  return desktopScale(windowWidth - editorWidth(windowWidth)) < READABLE_SCALE ? "phone" : "desktop";
}

/** Where the frame sits and how big it is, for a pane of this size. */
export function frameFor(device: PreviewDevice, pane: Box): Frame {
  const availableHeight = Math.max(pane.height - 2 * MARGIN_TOP, 240);
  if (device === "phone") {
    const height = Math.min(PHONE_HEIGHT + 2 * PHONE_BEZEL, availableHeight);
    return { width: PHONE_WIDTH + 2 * PHONE_BEZEL, height, scale: 1, top: MARGIN_TOP + (availableHeight - height) / 2 };
  }
  const scale = desktopScale(pane.width);
  return { width: DESKTOP_WIDTH, height: availableHeight / scale, scale, top: MARGIN_TOP };
}
