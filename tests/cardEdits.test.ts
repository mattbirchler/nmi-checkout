import { test, expect } from "bun:test";
import { lookupIsNewCard } from "../src/web/checkout/cardEdits";

/*
  A click on the pay button that is waiting for the surcharge is dropped when the card fields change. These are
  the decisions about what counts as a change, from what the payment component reports.
*/

test("a lookup that names another card is a change, and one that names the same card again is not", () => {
  expect(lookupIsNewCard("411111", "555555")).toBe(true);
  expect(lookupIsNewCard("45463411", "45397850")).toBe(true);
  expect(lookupIsNewCard("411111", "411111")).toBe(false);
  // Six digits and eight digits of one number are the same card.
  expect(lookupIsNewCard("454634", "45463411")).toBe(false);
  expect(lookupIsNewCard("45463411", "454634")).toBe(false);
  // The first lookup for a number names the card that was typed. Nothing changed.
  expect(lookupIsNewCard(undefined, "411111")).toBe(false);
});
