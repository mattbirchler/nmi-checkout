import { test, expect } from "bun:test";
import { unsavedOnLeave } from "../src/web/merchant/saveState";

test("a saved checkout can be left without a question", () => {
  expect(unsavedOnLeave("saved")).toBe(false);
});

test("a checkout that was deleted has nothing left to lose", () => {
  expect(unsavedOnLeave("gone")).toBe(false);
});

test("anything that has not reached the server is worth asking about", () => {
  for (const state of ["unsaved", "saving", "invalid", "offline", "error"] as const)
    expect(unsavedOnLeave(state)).toBe(true);
});
