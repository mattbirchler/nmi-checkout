import { test, expect } from "bun:test";
import { parseConfig, FONTS, type CheckoutConfig } from "../src/shared/config";
import { TEMPLATES } from "../src/shared/templates";
import { minimalBody } from "../src/web/merchant/dev/request";

function parsed(input: unknown): CheckoutConfig {
  const r = parseConfig(input);
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.config;
}

/** The contract: the body parses back to the same configuration, including after a trip through JSON text. */
function expectRoundTrip(c: CheckoutConfig) {
  const body = minimalBody(c);
  expect(parsed(body)).toEqual(c);
  expect(parsed(JSON.parse(JSON.stringify(body)))).toEqual(c);
}

const fixed = { type: "fixed", amount: 2500 };

test("round trips each of the four templates", () => {
  for (const t of TEMPLATES) expectRoundTrip(parsed({ name: t.label, ...(t.config as object) }));
});

test("round trips a configuration with every section customized", () => {
  expectRoundTrip(parsed({
    name: "Everything", mode: "live",
    charge: { type: "custom", minimum: 250, presets: [500, 1000], description: "Gift" },
    fields: {
      email: "optional", phone: "required", company: "optional", billingAddress: "required", shippingAddress: "optional",
      custom: [{ id: "size", label: "Size", type: "dropdown", options: ["S", "M"], required: true }],
    },
    content: {
      headline: "Hi", description: "There", thankYou: "",
      blocks: [{ id: "b1", text: "Block" }],
      consents: [{ id: "c1", label: "Agree", required: false }],
      links: [{ label: "Terms", url: "https://example.com/t" }],
    },
    branding: { logo: "https://example.com/l.png", color: "#112233", font: "Manrope", corners: "pill", theme: "dark", layout: "compact" },
    customer: { vaultId: "123", offerSave: true },
    surcharge: { enabled: true },
  }));
});

test("a default checkout yields only name and charge", () => {
  expect(minimalBody(parsed({ name: "x", charge: fixed }))).toEqual({ name: "x", charge: fixed });
});

test("a charge keeps its type and required keys and drops its defaults", () => {
  expect(minimalBody(parsed({ name: "x", charge: { type: "custom" } })).charge).toEqual({ type: "custom" });
  expect(minimalBody(parsed({ name: "x", charge: { type: "custom", minimum: 100, presets: [], description: "" } })).charge).toEqual({ type: "custom" });
  expect(minimalBody(parsed({ name: "x", charge: { type: "custom", minimum: 500 } })).charge).toEqual({ type: "custom", minimum: 500 });
  const items = [{ name: "Mug", unitAmount: 100, quantity: 1 }];
  expect(minimalBody(parsed({ name: "x", charge: { type: "items", items, tax: 0, shipping: 5 } })).charge)
    .toEqual({ type: "items", items, shipping: 5 });
  expect(minimalBody(parsed({ name: "x", charge: { type: "subscription", amount: 900, interval: "week", payments: 0 } })).charge)
    .toEqual({ type: "subscription", amount: 900, interval: "week" });
});

test("items that total only through tax still round trip", () => {
  expectRoundTrip(parsed({ name: "x", charge: { type: "items", items: [{ name: "Free", unitAmount: 0, quantity: 1 }], tax: 100 } }));
});

test("changing only branding.color yields only that key", () => {
  const body = minimalBody(parsed({ name: "x", charge: fixed, branding: { color: "#123456" } }));
  expect(body).toEqual({ name: "x", charge: fixed, branding: { color: "#123456" } });
});

test("a list that is empty where the default is empty is omitted, and a custom list is kept whole", () => {
  expect(minimalBody(parsed({ name: "x", charge: fixed, content: { blocks: [] }, fields: { custom: [] } }))).toEqual({ name: "x", charge: fixed });
  const field = { id: "po", label: "PO", type: "text", options: [], required: false };
  const body = minimalBody(parsed({ name: "x", charge: fixed, fields: { custom: [field] } }));
  expect(body.fields).toEqual({ custom: [field] });
});

test("customer.vaultId yields customer: { vaultId }", () => {
  expect(minimalBody(parsed({ name: "x", charge: fixed, customer: { vaultId: "abc" } })).customer).toEqual({ vaultId: "abc" });
});

test("null is omitted when it is the default and kept when it differs from a non-null default", () => {
  expect(minimalBody(parsed({ name: "x", charge: fixed })).branding).toBeUndefined();
  // thankYou defaults to a sentence, so an empty string must be kept
  expect(minimalBody(parsed({ name: "x", charge: fixed, content: { thankYou: "" } })).content).toEqual({ thankYou: "" });
});

test("surcharge needs live mode and a required billing address, and the body carries all three", () => {
  const billing = { billingAddress: "required" };
  const body = minimalBody(parsed({ name: "x", mode: "live", charge: fixed, fields: billing, surcharge: { enabled: true } }));
  expect(body).toEqual({ name: "x", mode: "live", charge: fixed, fields: billing, surcharge: { enabled: true } });
  expectRoundTrip(parsed(body));
});

test("keys come in a stable, readable order", () => {
  const body = minimalBody(parsed({
    surcharge: { enabled: true }, customer: { offerSave: true }, branding: { theme: "dark" }, content: { headline: "H" },
    fields: { phone: "optional", billingAddress: "required" }, charge: fixed, mode: "live", name: "x",
  }));
  expect(Object.keys(body)).toEqual(["name", "mode", "charge", "fields", "content", "branding", "customer", "surcharge"]);
});

// ---- property-style round trip -------------------------------------------------------------------------------

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// None starts or ends with whitespace, because the schema trims.
const NASTY = [
  "plain", "it's", 'say "hi"', "back\\slash", "line one\nline two", "$HOME", "`tick`", "</script>", "party 😀 time", "café",
  "a'b\"c\\d\n$HOME `x` </script> 😀 café", "a b c", "__proto__", "tab\there", "\\n is not a newline", "'; DROP TABLE x; --",
];

function generate(rnd: () => number): unknown {
  const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
  const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)]!;
  const maybe = (p = 0.5) => rnd() < p;
  const str = () => pick(NASTY);
  const mode3 = () => pick(["off", "optional", "required"] as const);
  const many = <T,>(max: number, make: (i: number) => T) => Array.from({ length: int(0, max) }, (_, i) => make(i));

  const type = pick(["fixed", "items", "custom", "subscription"] as const);
  const charge =
    type === "fixed" ? { type, amount: int(1, 5_000_000), ...(maybe() ? { description: str() } : {}) }
    : type === "items" ? {
      type,
      items: Array.from({ length: int(1, 4) }, () => ({ name: str(), unitAmount: int(0, 20_000) + 1, quantity: int(1, 999) })),
      ...(maybe() ? { tax: int(0, 5000) } : {}), ...(maybe() ? { shipping: int(0, 5000) } : {}),
    }
    : type === "custom" ? (() => {
      const minimum = maybe() ? int(1, 5000) : 100;
      return {
        type, ...(maybe() ? { minimum } : {}),
        presets: many(6, () => minimum + int(0, 20_000)), ...(maybe() ? { description: str() } : {}),
      };
    })()
    : { type, amount: int(1, 99_999), interval: pick(["week", "month", "year"] as const), ...(maybe() ? { payments: int(0, 999) } : {}), ...(maybe() ? { description: str() } : {}) };

  const mode = pick(["test", "live"] as const);
  const surchargeOn = mode === "live" && type !== "subscription" && maybe();

  return {
    name: str(), mode, charge,
    fields: {
      ...(maybe() ? { email: mode3() } : {}), ...(maybe() ? { phone: mode3() } : {}), ...(maybe() ? { company: mode3() } : {}),
      // Surcharging needs a required billing address; otherwise any setting, or none, is valid.
      ...(surchargeOn ? { billingAddress: "required" } : maybe() ? { billingAddress: mode3() } : {}),
      ...(maybe() ? { shippingAddress: mode3() } : {}),
      custom: many(4, (i) => {
        const t = pick(["text", "dropdown", "checkbox"] as const);
        return {
          id: `f_${i}`, label: str(), type: t, required: maybe(),
          options: t === "dropdown" ? Array.from({ length: int(1, 4) }, () => str()) : maybe(0.2) ? [str()] : [],
        };
      }),
    },
    content: {
      ...(maybe() ? { headline: str() } : {}), ...(maybe() ? { description: str() } : {}), ...(maybe() ? { thankYou: maybe(0.3) ? "" : str() } : {}),
      blocks: many(6, (i) => ({ id: `b${i}`, text: str() })),
      consents: many(4, (i) => ({ id: `c_${i}`, label: str(), required: maybe() })),
      links: many(4, () => ({ label: str(), url: pick(["https://example.com/a?x=it's&y=\"q\"", "http://example.com", "https://example.com/caf%C3%A9"]) })),
    },
    branding: {
      ...(maybe() ? { logo: pick([null, "https://example.com/l.png", "data:image/png;base64,iVBORw0KGgo="]) } : {}),
      ...(maybe() ? { color: pick(["#0B5FFF", "#aabbcc", "#123456", "#FFFFFF"]) } : {}),
      ...(maybe() ? { font: pick(FONTS) } : {}), ...(maybe() ? { corners: pick(["sharp", "rounded", "pill"] as const) } : {}),
      ...(maybe() ? { theme: pick(["light", "dark"] as const) } : {}), ...(maybe() ? { layout: pick(["split", "centered", "compact"] as const) } : {}),
    },
    customer: { ...(maybe() ? { vaultId: pick([null, "1234", "it's"]) } : {}), ...(maybe() ? { offerSave: maybe() } : {}) },
    surcharge: { enabled: surchargeOn },
  };
}

/** Deterministic: the same 200 configurations on every run. */
function generatedConfigs(count = 200): CheckoutConfig[] {
  const rnd = mulberry32(20261003);
  return Array.from({ length: count }, () => parsed(generate(rnd)));
}

test("property: 200 generated configurations round trip", () => {
  const configs = generatedConfigs(200);
  expect(new Set(configs.map((c) => c.charge.type))).toEqual(new Set(["fixed", "items", "custom", "subscription"]));
  expect(configs.some((c) => c.mode === "live" && c.surcharge.enabled)).toBe(true);
  expect(configs.some((c) => c.fields.custom.some((f) => f.type === "dropdown"))).toBe(true);
  for (const c of configs) expectRoundTrip(c);
});

test("an item linked to Product Manager is sent as its SKU and quantity, and a typed one whole", () => {
  const items = [
    { name: "Logo tee", unitAmount: 2450, quantity: 2, sku: "TEE-1", unitTax: 100 },
    { name: "Gift wrap", unitAmount: 300, quantity: 1 },
  ];
  expect(minimalBody(parsed({ name: "x", charge: { type: "items", items } })).charge).toEqual({
    type: "items", items: [{ sku: "TEE-1", quantity: 2 }, { name: "Gift wrap", unitAmount: 300, quantity: 1 }],
  });
});

test("the links and the receipt switch are sent only when they are set", () => {
  const body = minimalBody(parsed({
    name: "x", charge: { type: "fixed", amount: 100 }, receipt: { email: true }, redirects: { successUrl: "https://a.example/ok" },
  }));
  expect(body.receipt).toEqual({ email: true });
  expect(body.redirects).toEqual({ successUrl: "https://a.example/ok" });
  const plain = minimalBody(parsed({ name: "x", charge: { type: "fixed", amount: 100 } }));
  expect("receipt" in plain || "redirects" in plain).toBe(false);
});
