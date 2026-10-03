import { test, expect } from "bun:test";
import { parseConfig } from "../src/shared/config";

const minimal = { name: "Invoice", charge: { type: "fixed", amount: 2500 } };

test("fills defaults for a minimal fixed checkout", () => {
  const r = parseConfig(minimal);
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  expect(r.config.mode).toBe("test");
  expect(r.config.fields.email).toBe("required");
  expect(r.config.fields.billingAddress).toBe("off");
  expect(r.config.branding.layout).toBe("split");
  expect(r.config.customer.vaultId).toBeNull();
  expect(r.config.surcharge.enabled).toBe(false);
});

test("accepts every charge type", () => {
  const charges = [
    { type: "fixed", amount: 100 },
    { type: "items", items: [{ name: "Mug", unitAmount: 1200, quantity: 2 }], tax: 198, shipping: 500 },
    { type: "custom", minimum: 500, presets: [1000, 2500] },
    { type: "subscription", amount: 1900, interval: "month" },
  ];
  for (const charge of charges) expect(parseConfig({ name: "x", charge }).ok).toBe(true);
});

test("rejects non-integer and zero amounts", () => {
  expect(parseConfig({ name: "x", charge: { type: "fixed", amount: 25.5 } }).ok).toBe(false);
  expect(parseConfig({ name: "x", charge: { type: "fixed", amount: 0 } }).ok).toBe(false);
});

test("reports the field path for an error", () => {
  const r = parseConfig({ name: "x", charge: { type: "items", items: [] } });
  if (r.ok) throw new Error("expected failure");
  expect(r.errors[0]!.field).toBe("charge.items");
});

test("rejects surcharge on test and on subscriptions", () => {
  const onTest = parseConfig({ ...minimal, mode: "test", surcharge: { enabled: true } });
  const onSub = parseConfig({
    name: "x", mode: "live", surcharge: { enabled: true },
    charge: { type: "subscription", amount: 1900, interval: "month" },
  });
  expect(onTest.ok).toBe(false);
  expect(onSub.ok).toBe(false);
  expect(parseConfig({ ...minimal, mode: "live", surcharge: { enabled: true } }).ok).toBe(true);
});

test("rejects presets below the minimum, duplicate custom field ids and empty dropdowns", () => {
  expect(parseConfig({ name: "x", charge: { type: "custom", minimum: 500, presets: [100] } }).ok).toBe(false);
  const field = { id: "po", label: "PO number", type: "text" };
  expect(parseConfig({ ...minimal, fields: { custom: [field, field] } }).ok).toBe(false);
  expect(parseConfig({ ...minimal, fields: { custom: [{ id: "size", label: "Size", type: "dropdown" }] } }).ok).toBe(false);
});

test("rejects a bad brand color and an unknown font", () => {
  expect(parseConfig({ ...minimal, branding: { color: "blue" } }).ok).toBe(false);
  expect(parseConfig({ ...minimal, branding: { font: "Comic Sans" } }).ok).toBe(false);
});

const withContent = (content: object) => parseConfig({ ...minimal, content });
const withLogo = (logo: unknown) => parseConfig({ ...minimal, branding: { logo } });
const messages = (r: ReturnType<typeof parseConfig>) => (r.ok ? [] : r.errors.map((e) => e.message));

test("links accept only http and https", () => {
  for (const url of ["https://example.com/terms", "http://example.com"])
    expect(withContent({ links: [{ label: "Terms", url }] }).ok).toBe(true);
  for (const url of ["javascript:alert(1)", "data:text/html,x", "ftp://x"]) {
    const r = withContent({ links: [{ label: "Terms", url }] });
    expect(r.ok).toBe(false);
    expect(messages(r)).toContain("Links must start with http:// or https://");
  }
});

test("the logo is null, an http(s) URL or an image data URL", () => {
  for (const logo of [null, "https://example.com/a.png", "http://example.com/a.png",
    "data:image/png;base64,AAAA", "data:image/jpeg;base64,AAAA", "data:image/webp;base64,AAAA",
    "data:image/gif;base64,AAAA", "data:image/svg+xml;base64,AAAA", "data:image/svg+xml;utf8,<svg/>"])
    expect(withLogo(logo).ok).toBe(true);
  for (const logo of ["javascript:alert(1)", "data:text/html,x", "data:text/html;base64,AAAA", "ftp://x/a.png", "logo.png", ""]) {
    const r = withLogo(logo);
    expect(r.ok).toBe(false);
    expect(messages(r)).toContain("The logo must be an image");
  }
});

test("consent ids and block ids must be unique", () => {
  const consent = (id: string) => ({ id, label: "I agree", required: true });
  expect(withContent({ consents: [consent("a"), consent("b")] }).ok).toBe(true);
  const dupConsent = withContent({ consents: [consent("a"), consent("a")] });
  expect(dupConsent).toMatchObject({ ok: false, errors: [{ field: "content.consents.1.id", message: "Consent ids must be unique" }] });
  const block = (id: string) => ({ id, text: "Hello" });
  expect(withContent({ blocks: [block("a"), block("b")] }).ok).toBe(true);
  const dupBlock = withContent({ blocks: [block("a"), block("a")] });
  expect(dupBlock).toMatchObject({ ok: false, errors: [{ field: "content.blocks.1.id", message: "Block ids must be unique" }] });
});
