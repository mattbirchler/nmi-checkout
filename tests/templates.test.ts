import { test, expect } from "bun:test";
import { parsedTemplates, TEMPLATES } from "../src/shared/templates";

test("there are four templates with the expected keys and labels", () => {
  expect(TEMPLATES.map((t) => [t.key, t.label])).toEqual([
    ["invoice", "Invoice payment"], ["order", "Product order"], ["donation", "Donation"], ["membership", "Membership"],
  ]);
  for (const t of TEMPLATES) expect(t.description.length).toBeGreaterThan(10);
});

test("every template is a valid test-mode checkout once it has a name", () => {
  const parsed = parsedTemplates();
  expect(parsed.map((t) => t.key)).toEqual(TEMPLATES.map((t) => t.key));
  for (const t of parsed) {
    expect(t.config.name).toBe(t.label);
    expect(t.config.mode).toBe("test");
    // Every default is filled in, so the builder can edit any of it.
    expect(t.config.branding.corners).toBeDefined();
    expect(t.config.fields.email).toBeDefined();
  }
});

test("the templates cover the four charge types", () => {
  expect(TEMPLATES.map((t) => (t.config as any).charge.type)).toEqual(["fixed", "items", "custom", "subscription"]);
});
