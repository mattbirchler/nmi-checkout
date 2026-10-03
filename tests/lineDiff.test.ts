import { test, expect } from "bun:test";
import { changedLines } from "../src/web/merchant/dev/lineDiff";

test("identical text has no changed lines", () => {
  expect(changedLines("a\nb\nc", "a\nb\nc")).toEqual([]);
});

test("one changed value gives that line", () => {
  expect(changedLines('{\n  "a": 1,\n  "b": 2\n}', '{\n  "a": 1,\n  "b": 3\n}')).toEqual([2]);
});

test("an inserted block gives its lines only", () => {
  expect(changedLines("a\nb\nc\nd", "a\nb\nx\ny\nc\nd")).toEqual([2, 3]);
});

test("a removed block marks nothing", () => {
  expect(changedLines("a\nb\nx\ny\nc\nd", "a\nb\nc\nd")).toEqual([]);
});

test("repeated lines do not confuse the match", () => {
  expect(changedLines("}\n}\n}", "}\n}\n}\n}")).toEqual([3]);
  expect(changedLines("a\n}\nb\n}", "a\n}\nnew\nb\n}")).toEqual([2]);
});

test("empty before marks every line", () => {
  expect(changedLines("", "a\nb")).toEqual([0, 1]);
});
