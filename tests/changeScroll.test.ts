import { test, expect } from "bun:test";
import { scrollForChange } from "../src/web/merchant/dev/changeScroll";

// 20px lines, a block 200px tall (10 lines), 10px of padding above the first line.
const LINE = 20, PAD = 10, VIEW = 200;
const at = (scrollTop: number, first: number, last: number) => scrollForChange({ lineHeight: LINE, padTop: PAD, viewHeight: VIEW, scrollTop, first, last });

test("a change that is all in view moves nothing", () => {
  expect(at(0, 2, 5)).toBe(0);
  expect(at(60, 3, 11)).toBe(60);
  // The first and last lines of the view count as in view when they are whole.
  expect(at(10, 0, 9)).toBe(10);
});

test("a change whose end is cut off is brought wholly into view, with a line of what comes before it", () => {
  // Lines 6 to 13: the first was in view and the last was not, which is the case the block used to leave alone.
  expect(at(0, 6, 13)).toBe(PAD + 6 * LINE - LINE);
  const top = at(0, 6, 13);
  expect(PAD + 14 * LINE).toBeLessThanOrEqual(top + VIEW);
});

test("a change below or above the view is scrolled to", () => {
  expect(at(0, 30, 31)).toBe(PAD + 30 * LINE - LINE);
  expect(at(600, 4, 4)).toBe(PAD + 4 * LINE - LINE);
});

test("a change that only just fits gives up the line before it, so its last line shows", () => {
  // Ten lines in a ten line view: the first changed line goes to the very top.
  expect(at(0, 5, 14)).toBe(PAD + 5 * LINE);
});

test("a change taller than the block shows its start", () => {
  expect(at(0, 5, 40)).toBe(PAD + 5 * LINE);
  expect(at(900, 5, 40)).toBe(PAD + 5 * LINE);
});

test("never above the top", () => {
  expect(at(300, 0, 0)).toBe(0);
});
