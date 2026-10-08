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
  // The sentence the API's 422 carries, which is the one the builder says.
  expect(onSub.ok ? [] : onSub.errors).toContainEqual({ field: "surcharge.enabled", message: "Surcharging is not available for subscriptions." });
  expect(parseConfig({ ...minimal, mode: "live", fields: { billingAddress: "required" }, surcharge: { enabled: true } }).ok).toBe(true);
});

test("surcharging needs a required billing address", () => {
  const live = (billingAddress?: string) => parseConfig({
    ...minimal, mode: "live", surcharge: { enabled: true }, ...(billingAddress ? { fields: { billingAddress } } : {}),
  });
  expect(live("required").ok).toBe(true);
  for (const r of [live("optional"), live("off"), live()]) {
    expect(r).toEqual({ ok: false, errors: [{ field: "fields.billingAddress", message: "Surcharging needs a required billing address" }] });
  }
  // With surcharging off, the billing address is the merchant's choice.
  for (const billingAddress of ["off", "optional", "required"])
    expect(parseConfig({ ...minimal, mode: "live", fields: { billingAddress } }).ok).toBe(true);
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
    expect(messages(r)).toContain("Enter a link that starts with https://");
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

/* The builder shows these under the control that caused them, so they have to read as plain language. */

const messageAt = (r: ReturnType<typeof parseConfig>, field: string) =>
  (r.ok ? undefined : r.errors.find((e) => e.field === field)?.message);
const withCharge = (charge: object) => parseConfig({ name: "x", charge });
const withCustom = (...custom: object[]) => parseConfig({ ...minimal, fields: { custom } });

test("amounts fail with messages a merchant can read", () => {
  expect(messageAt(withCharge({ type: "fixed", amount: 0 }), "charge.amount")).toBe("Enter an amount greater than zero");
  expect(messageAt(withCharge({ type: "fixed", amount: Number.NaN }), "charge.amount")).toBe("Enter an amount");
  expect(messageAt(withCharge({ type: "fixed", amount: 25.5 }), "charge.amount")).toBe("Enter an amount in dollars and cents");
  expect(messageAt(withCharge({ type: "fixed", amount: 100_000_000 }), "charge.amount")).toBe("That amount is too large");
  expect(messageAt(withCharge({ type: "subscription", amount: 0, interval: "month" }), "charge.amount")).toBe("Enter an amount greater than zero");
  expect(messageAt(withCharge({ type: "custom", minimum: 0 }), "charge.minimum")).toBe("Enter an amount greater than zero");
  expect(messageAt(withCharge({ type: "custom", minimum: 100, presets: [0] }), "charge.presets.0")).toBe("Enter an amount greater than zero");
  expect(messageAt(withCharge({ type: "custom", presets: [1, 2, 3, 4, 5, 6, 7].map((n) => n * 100) }), "charge.presets"))
    .toBe("You can have up to 6 preset amounts");
  expect(messageAt(withCharge({ type: "custom", minimum: 500, presets: [100] }), "charge.presets.0")).toBe("Preset is below the minimum amount");
});

test("line items fail with messages a merchant can read", () => {
  const item = { name: "Mug", unitAmount: 1200, quantity: 1 };
  const withItem = (patch: object) => withCharge({ type: "items", items: [{ ...item, ...patch }] });
  expect(messageAt(withCharge({ type: "items", items: [] }), "charge.items")).toBe("Add at least one item");
  expect(messageAt(withItem({ name: "  " }), "charge.items.0.name")).toBe("Enter a name for this item");
  expect(messageAt(withItem({ unitAmount: Number.NaN }), "charge.items.0.unitAmount")).toBe("Enter an amount");
  expect(messageAt(withItem({ quantity: 0 }), "charge.items.0.quantity")).toBe("Quantity must be at least 1");
  expect(messageAt(withItem({ quantity: 1000 }), "charge.items.0.quantity")).toBe("Quantity can be at most 999");
  expect(messageAt(withItem({ quantity: 1.5 }), "charge.items.0.quantity")).toBe("Quantity must be a whole number");
  expect(messageAt(withItem({ quantity: Number.NaN }), "charge.items.0.quantity")).toBe("Enter a quantity");
  expect(messageAt(withCharge({ type: "items", items: [item], tax: Number.NaN }), "charge.tax")).toBe("Enter an amount");
});

test("line items that add up to nothing, or to too much, are refused", () => {
  const free = withCharge({ type: "items", items: [{ name: "Mug", unitAmount: 0, quantity: 2 }] });
  expect(messageAt(free, "charge.items")).toBe("The total must be more than zero");
  expect(withCharge({ type: "items", items: [{ name: "Mug", unitAmount: 0, quantity: 1 }], shipping: 500 }).ok).toBe(true);
  const huge = withCharge({ type: "items", items: [{ name: "Mug", unitAmount: 99_999_999, quantity: 2 }] });
  expect(messageAt(huge, "charge.items")).toBe("The total is too large");
});

test("a subscription's number of payments fails with messages a merchant can read", () => {
  const sub = (payments: number) => withCharge({ type: "subscription", amount: 1900, interval: "month", payments });
  expect(messageAt(sub(Number.NaN), "charge.payments")).toBe("Enter a number of payments");
  expect(messageAt(sub(1.5), "charge.payments")).toBe("Enter a whole number of payments");
  expect(messageAt(sub(1000), "charge.payments")).toBe("A subscription can have at most 999 payments");
});

test("custom fields fail with messages a merchant can read", () => {
  const field = { id: "size", label: "Size", type: "dropdown", options: ["Small"] };
  expect(messageAt(withCustom({ ...field, label: "" }), "fields.custom.0.label")).toBe("Enter a label for this field");
  expect(messageAt(withCustom({ ...field, options: [] }), "fields.custom.0.options")).toBe("A dropdown needs at least one option");
  expect(messageAt(withCustom({ ...field, options: ["Small", " "] }), "fields.custom.0.options.1")).toBe("Enter some text for this option");
  expect(messageAt(withCustom({ ...field, options: Array.from({ length: 31 }, (_, i) => `Option ${i}`) }), "fields.custom.0.options"))
    .toBe("A dropdown can have up to 30 options");
  const eleven = Array.from({ length: 11 }, (_, i) => ({ id: `f${i}`, label: `Field ${i}`, type: "text" }));
  expect(messageAt(withCustom(...eleven), "fields.custom")).toBe("You can have up to 10 custom fields");
});

test("content fails with messages a merchant can read", () => {
  const at = (content: object, field: string) => messageAt(withContent(content), field);
  expect(at({ headline: "x".repeat(121) }, "content.headline")).toBe("Use 120 characters or fewer");
  expect(at({ blocks: [{ id: "a", text: " " }] }, "content.blocks.0.text")).toBe("Enter some text, or remove this block");
  expect(at({ blocks: Array.from({ length: 7 }, (_, i) => ({ id: `b${i}`, text: "Text" })) }, "content.blocks")).toBe("You can have up to 6 text blocks");
  expect(at({ consents: [{ id: "a", label: "" }] }, "content.consents.0.label")).toBe("Enter a label for this checkbox");
  expect(at({ consents: Array.from({ length: 5 }, (_, i) => ({ id: `c${i}`, label: "I agree" })) }, "content.consents")).toBe("You can have up to 4 checkboxes");
  expect(at({ links: [{ label: "", url: "https://example.com" }] }, "content.links.0.label")).toBe("Enter a label for this link");
  expect(at({ links: [{ label: "Terms", url: "" }] }, "content.links.0.url")).toBe("Enter a link that starts with https://");
  expect(at({ links: [{ label: "Terms", url: "example.com/terms" }] }, "content.links.0.url")).toBe("Enter a link that starts with https://");
  expect(at({ links: [{ label: "Terms", url: `https://example.com/${"x".repeat(500)}` }] }, "content.links.0.url")).toBe("Use 500 characters or fewer");
  expect(at({ links: Array.from({ length: 5 }, () => ({ label: "Terms", url: "https://example.com" })) }, "content.links")).toBe("You can have up to 4 links");
});

test("branding fails with messages a merchant can read", () => {
  const at = (branding: object) => messageAt(parseConfig({ ...minimal, branding }), Object.keys(branding).map((k) => `branding.${k}`)[0]!);
  for (const color of ["blue", "#0F6", "#0F62FE0", "0F62FE", ""]) expect(at({ color })).toBe("Enter a color like #0F62FE");
  expect(at({ logo: `data:image/png;base64,${"A".repeat(700_000)}` })).toBe("That image is too large. Use one under 400 KB.");
});

test("success and cancel links are optional web addresses, and an emptied box is no link", () => {
  const base = { name: "x", charge: { type: "fixed", amount: 100 } };
  const none = parseConfig(base);
  expect(none.ok && none.config.redirects).toEqual({ successUrl: null, cancelUrl: null });
  const both = parseConfig({ ...base, redirects: { successUrl: " https://a.example/ok ", cancelUrl: "" } });
  expect(both.ok && both.config.redirects).toEqual({ successUrl: "https://a.example/ok", cancelUrl: null });
  const bad = parseConfig({ ...base, redirects: { successUrl: "javascript:alert(1)" } });
  expect(bad.ok).toBe(false);
  if (!bad.ok) expect(bad.errors).toEqual([{ field: "redirects.successUrl", message: "Enter a link that starts with https://" }]);
});

test("emailing a receipt needs a required email address", () => {
  const base = { name: "x", charge: { type: "fixed", amount: 100 }, receipt: { email: true } };
  expect(parseConfig(base).ok).toBe(true);
  for (const email of ["optional", "off"]) {
    const r = parseConfig({ ...base, fields: { email } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toEqual([{ field: "fields.email", message: "Emailing a receipt needs a required email address" }]);
  }
});

test("a portal can be named only on a subscription checkout", () => {
  const sub = { name: "M", charge: { type: "subscription", amount: 2900, interval: "month" }, manage: { portalId: "po_1" } };
  expect(parseConfig(sub)).toMatchObject({ ok: true, config: { manage: { portalId: "po_1" } } });
  expect(parseConfig({ name: "M", charge: { type: "fixed", amount: 100 } })).toMatchObject({ ok: true, config: { manage: { portalId: null } } });
  const fixed = parseConfig({ name: "M", charge: { type: "fixed", amount: 100 }, manage: { portalId: "po_1" } });
  expect(fixed.ok ? [] : fixed.errors).toEqual([{ field: "manage.portalId", message: "Only a subscription checkout can link to a portal" }]);
});
