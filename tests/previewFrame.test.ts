import { test, expect } from "bun:test";
import { defaultDevice, desktopScale, frameFor } from "../src/web/merchant/previewFrame";

test("the desktop window is scaled to fit the pane, and never enlarged", () => {
  expect(desktopScale(1040)).toBeCloseTo(0.75, 2);
  expect(desktopScale(2400)).toBe(1);
});

test("a window with room for a readable desktop preview starts on desktop", () => {
  expect(defaultDevice(1440)).toBe("desktop");
  expect(defaultDevice(1280)).toBe("desktop");
});

test("where the desktop preview would be about half size or less, the builder starts on the phone", () => {
  // At 1100 the pane is 700 wide and the 1280 page would be drawn at 0.51.
  expect(desktopScale(700)).toBeCloseTo(0.51, 2);
  expect(defaultDevice(1100)).toBe("phone");
  expect(defaultDevice(900)).toBe("phone");
});

test("the frame for each device", () => {
  expect(frameFor("desktop", { width: 1040, height: 844 })).toMatchObject({ width: 1280, scale: 0.75, top: 32 });
  expect(frameFor("phone", { width: 700, height: 844 })).toMatchObject({ width: 410, scale: 1 });
});
