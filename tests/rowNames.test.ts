import { test, expect } from "bun:test";
import { rowName } from "../src/web/merchant/rowNames";

test("a row with a name of its own is called by it", () => {
  expect(rowName(["Stoneware mug", "Linen tea towel"], 0)).toBe("Stoneware mug");
  expect(rowName(["PO number"], 0)).toBe("PO number");
});

test("rows that share a name are told apart by position", () => {
  const names = ["Stoneware mug", "Linen tea towel", "Stoneware mug"];
  expect(rowName(names, 0)).toBe("1, Stoneware mug");
  expect(rowName(names, 2)).toBe("3, Stoneware mug");
  expect(rowName(names, 1)).toBe("Linen tea towel");
});

test("names that differ only in case or spacing count as the same", () => {
  expect(rowName(["Mug", " mug "], 1)).toBe("2, mug");
});

test("a row with no name yet is called by its position alone", () => {
  expect(rowName(["", "Mug"], 0)).toBe("1");
  expect(rowName(["  "], 0)).toBe("1");
});
