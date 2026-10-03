import { test, expect } from "bun:test";
import { parseConfig, type CheckoutConfig } from "../src/shared/config";
import { TEMPLATES } from "../src/shared/templates";
import { runBody } from "../src/web/merchant/dev/DevelopersPanel";

const config = (input: unknown): CheckoutConfig => {
  const r = parseConfig(input);
  if (!r.ok) throw new Error("bad config");
  return r.config;
};

test("the body that is run parses back to the draft, with the name marked as coming from the API", () => {
  for (const t of TEMPLATES) {
    const draft = config({ name: t.label, ...(t.config as object), customer: { vaultId: "abc", offerSave: true } });
    const body = runBody(draft) as { name: string };
    expect(body.name).toBe(`${t.label} (API)`);
    expect(config(body)).toEqual({ ...draft, name: `${t.label} (API)` });
    // The minimal body, not the whole configuration: nothing the schema would fill in by itself.
    expect(body).not.toHaveProperty("surcharge");
  }
});

test("a name at the length limit is cut to make room for the suffix", () => {
  const draft = config({ name: `${"n".repeat(70)} ${"m".repeat(9)}`, charge: { type: "fixed", amount: 100 } });
  const { name } = runBody(draft) as { name: string };
  expect(name).toBe(`${"n".repeat(70)} ${"m".repeat(3)} (API)`);
  expect(name.length).toBe(80);
  expect(config(runBody(draft)).name).toBe(name);
  // Cut at a space: no space is left before the suffix's own.
  const spaced = config({ name: `${"n".repeat(73)} ${"m".repeat(6)}`, charge: { type: "fixed", amount: 100 } });
  expect((runBody(spaced) as { name: string }).name).toBe(`${"n".repeat(73)} (API)`);
});

test("a draft that is not valid is sent as it is, so the API answers with its own errors", () => {
  const draft = config({ name: "Invoice", charge: { type: "fixed", amount: 100 }, branding: { color: "#112233" } });
  const cleared = structuredClone(draft);
  (cleared.charge as { amount: number }).amount = Number.NaN;
  const sent = JSON.parse(JSON.stringify(runBody(cleared)));
  expect(sent.name).toBe("Invoice (API)");
  expect(sent.branding.color).toBe("#112233");
  const parsed = parseConfig(sent);
  expect(parsed).toEqual({ ok: false, errors: [{ field: "charge.amount", message: "Enter an amount" }] });

  // An empty name is left empty, or the suffix would hide the error.
  const unnamed = { ...draft, name: "  " };
  const result = parseConfig(runBody(unnamed));
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.errors.map((e) => e.field)).toEqual(["name"]);
});
