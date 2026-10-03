import { test, expect } from "bun:test";
import { parseConfig } from "../src/shared/config";
import { addOption, changeFieldType, SEED_OPTION, seedOptionWaiting } from "../src/web/merchant/customFieldType";

const field = { id: "size", label: "Size", type: "text" as const, options: [] as string[], required: false };
const valid = (custom: object) => parseConfig({ name: "x", charge: { type: "fixed", amount: 100 }, fields: { custom: [custom] } }).ok;

test("a field changed to a dropdown gets one option, so the checkout can still be saved", () => {
  const next = { ...field, options: [] as string[] };
  expect(changeFieldType(next, "dropdown")).toBe(true);
  expect(next).toMatchObject({ type: "dropdown", options: [SEED_OPTION] });
  expect(SEED_OPTION).toBe("Option 1");
  expect(valid(next)).toBe(true);
});

test("a dropdown that already has options keeps them", () => {
  const next = { ...field, options: ["Small", "Large"] };
  expect(changeFieldType(next, "dropdown")).toBe(false);
  expect(next.options).toEqual(["Small", "Large"]);
});

test("other types are changed and nothing is seeded", () => {
  const next = { ...field, options: [] as string[] };
  expect(changeFieldType(next, "checkbox")).toBe(false);
  expect(next).toMatchObject({ type: "checkbox", options: [] });
});

test("the first option a merchant adds takes the place of the seeded one", () => {
  expect(addOption([SEED_OPTION], "Small", true)).toEqual(["Small"]);
});

test("after that, and for a dropdown that was never seeded, options are added to the end", () => {
  expect(addOption(["Small"], "Large", false)).toEqual(["Small", "Large"]);
  expect(addOption([SEED_OPTION], "Option 2", false)).toEqual([SEED_OPTION, "Option 2"]);
  // Seeded, but the merchant has changed the list since.
  expect(addOption([SEED_OPTION, "Small"], "Large", true)).toEqual([SEED_OPTION, "Small", "Large"]);
});

test("the note about replacing Option 1 shows only while Option 1 is all there is", () => {
  expect(seedOptionWaiting([SEED_OPTION], true)).toBe(true);
  // The merchant has added their own, which took its place.
  expect(seedOptionWaiting(["Small"], true)).toBe(false);
  expect(seedOptionWaiting(["Small", "Large"], true)).toBe(false);
  expect(seedOptionWaiting([], true)).toBe(false);
  // A dropdown the merchant themselves gave an "Option 1".
  expect(seedOptionWaiting([SEED_OPTION], false)).toBe(false);
});
