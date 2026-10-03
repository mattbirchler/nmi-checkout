import { test, expect } from "bun:test";
import { TEMPLATES } from "../src/shared/templates";
import { parseConfig } from "../src/shared/config";

test("there are four templates with the expected keys and labels", () => {
  expect(TEMPLATES.map((t) => [t.key, t.label])).toEqual([
    ["invoice", "Invoice payment"], ["order", "Product order"], ["donation", "Donation"], ["membership", "Membership"],
  ]);
  for (const t of TEMPLATES) expect(t.description.length).toBeGreaterThan(10);
});

test("every template is a valid test-mode checkout once it has a name", () => {
  for (const t of TEMPLATES) {
    const parsed = parseConfig({ ...(t.config as object), name: t.label });
    expect(parsed).toMatchObject({ ok: true });
    if (parsed.ok) expect(parsed.config.mode).toBe("test");
  }
});

test("the templates cover the four charge types", () => {
  expect(TEMPLATES.map((t) => (t.config as any).charge.type)).toEqual(["fixed", "items", "custom", "subscription"]);
});
