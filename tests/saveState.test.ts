import { test, expect } from "bun:test";
import { linkProblem, placeOfError, unsavedOnLeave } from "../src/web/merchant/saveState";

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

test("a link is offered only when what is on screen is what customers will get", () => {
  expect(linkProblem("saved")).toBeNull();
});

test("an invalid draft, a failed save and a deleted checkout each say why there is no link", () => {
  expect(linkProblem("invalid")).toMatch(/highlighted field/);
  expect(linkProblem("offline")).toMatch(/saved/);
  expect(linkProblem("error")).toMatch(/saved/);
  expect(linkProblem("gone")).toMatch(/deleted/);
  // Still on its way after the wait: the link would open the checkout as it was.
  expect(linkProblem("saving")).toMatch(/saved/);
  expect(linkProblem("unsaved")).toMatch(/saved/);
});

test("none of the reasons uses an em dash", () => {
  for (const state of ["invalid", "offline", "error", "gone", "saving", "unsaved"] as const)
    expect(linkProblem(state)).not.toContain("—");
});

test("an error is traced to the part of the builder that holds its field", () => {
  expect(placeOfError("name")).toBe("name");
  expect(placeOfError("charge.amount")).toBe("charge");
  expect(placeOfError("charge.items.3.quantity")).toBe("charge");
  expect(placeOfError("fields.custom.0.options")).toBe("fields");
  expect(placeOfError("content.links.1.url")).toBe("content");
  expect(placeOfError("branding.color")).toBe("branding");
  expect(placeOfError("customer.offerSave")).toBe("payment");
  expect(placeOfError("surcharge.enabled")).toBe("payment");
});

test("an error on a path nobody knows goes to the first section", () => {
  expect(placeOfError("mode")).toBe("charge");
  expect(placeOfError("")).toBe("charge");
});
