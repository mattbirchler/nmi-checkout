import { test, expect } from "bun:test";
import { contrastNote, couldBecomeHex, readHex } from "../src/web/merchant/color";

test("a typed color is read with or without the #, in either case", () => {
  expect(readHex("#0F62FE")).toBe("#0F62FE");
  expect(readHex("0f62fe")).toBe("#0F62FE");
  expect(readHex("  #0b5fff ")).toBe("#0B5FFF");
});

test("three digits are the short form of six", () => {
  expect(readHex("#0f6")).toBe("#00FF66");
  expect(readHex("abc")).toBe("#AABBCC");
});

test("anything else is not a color", () => {
  for (const text of ["", "#", "#12", "#1234", "#12345", "#1234567", "red", "#GGGGGG", "rgb(0,0,0)", "# 0F62FE"])
    expect(readHex(text)).toBeNull();
});

test("text that is still on its way to a color is told apart from text that never will be", () => {
  for (const text of ["", "#", "0", "#0F", "#0f62f", "0F62FE"]) expect(couldBecomeHex(text)).toBe(true);
  for (const text of ["red", "#G", "#0F62FE0", "rgb(", "##"]) expect(couldBecomeHex(text)).toBe(false);
});

test("a color close to the page background gets a note that names the page", () => {
  expect(contrastNote("#FFE066", "light")).toContain("light page");
  expect(contrastNote("#FFFFFF", "light")).toContain("darker");
  expect(contrastNote("#1F2A33", "dark")).toContain("dark page");
  expect(contrastNote("#000000", "dark")).toContain("lighter");
});

test("a color that stands out from the page gets no note", () => {
  expect(contrastNote("#0B5FFF", "light")).toBeNull();
  expect(contrastNote("#14171A", "light")).toBeNull();
  expect(contrastNote("#FFE066", "dark")).toBeNull();
  expect(contrastNote("#FFFFFF", "dark")).toBeNull();
});

test("the note appears exactly where the checkout starts outlining its buttons", () => {
  // #949494 is 3.03:1 on white and #959595 is 2.99:1. The checkout's own threshold is 3:1.
  expect(contrastNote("#949494", "light")).toBeNull();
  expect(contrastNote("#959595", "light")).not.toBeNull();
});
