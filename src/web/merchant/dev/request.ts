import { checkoutConfigSchema, parseConfig, type CheckoutConfig } from "../../../shared/config";

type Plain = Record<string, unknown>;

const isPlain = (v: unknown): v is Plain => typeof v === "object" && v !== null && !Array.isArray(v);

function deepEqual(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  }
  if (isPlain(a) && isPlain(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => k in b && deepEqual(a[k], b[k]));
  }
  return Object.is(a, b);
}

/**
  What `value` has that `defaults` does not, or undefined when they are equal. Objects are compared key by key.
  An array is one value: it is kept whole when it differs and dropped when it is equal, never diffed inside.
*/
function without(value: unknown, defaults: unknown): unknown {
  if (deepEqual(value, defaults)) return undefined;
  if (!isPlain(value) || !isPlain(defaults)) return value;
  const out: Plain = {};
  for (const [k, v] of Object.entries(value)) {
    const kept = without(v, defaults[k]);
    if (kept !== undefined) out[k] = kept;
  }
  return out;
}

// What every section looks like when a request says nothing about it. The charge is irrelevant to these, so a trivial one is used.
const DEFAULTS: Plain = (() => {
  const r = parseConfig({ name: "x", charge: { type: "fixed", amount: 1 } });
  if (!r.ok) throw new Error("The schema no longer accepts a minimal checkout");
  return r.config;
})();

/** The schema of one charge type, found through the checkout schema so no list of charge types is kept here. */
function chargeSchema(type: string) {
  const union = checkoutConfigSchema.innerType().shape.charge;
  const option = union.options.find((o) => o.shape.type.value === type);
  if (!option) throw new Error(`Unknown charge type ${type}`);
  return option;
}

/**
  A charge as the schema would fill it in if only its required keys were sent: the type plus every key without a default.
  Parsing the charge schema directly (not a whole checkout) keeps the cross-field rules, which depend on other keys, out of it.
*/
function chargeDefaults(charge: CheckoutConfig["charge"]): Plain {
  const schema = chargeSchema(charge.type);
  const required: Plain = {};
  for (const [key, field] of Object.entries(schema.shape)) {
    if (!field.isOptional()) required[key] = (charge as Plain)[key];
  }
  return schema.parse(required) as Plain;
}

function chargeBody(charge: CheckoutConfig["charge"]): Plain {
  const defaults = chargeDefaults(charge);
  const schema = chargeSchema(charge.type);
  const out: Plain = {};
  for (const [key, value] of Object.entries(charge)) {
    if (!schema.shape[key as keyof typeof schema.shape]!.isOptional() || !deepEqual(value, defaults[key])) out[key] = value;
  }
  // An item linked to Product Manager is sent as its SKU and quantity: the server fills in the rest from the product.
  if (charge.type === "items")
    out.items = charge.items.map((item) => (item.sku === undefined ? item : { sku: item.sku, quantity: item.quantity }));
  return out;
}

/**
  The smallest request body that the API turns back into `config`: the name and charge, plus only what differs from the schema's defaults.
  An item linked to Product Manager is named by its SKU alone, which the server completes; everything else `parseConfig` accepts as it is.
  Nothing here depends on the mode: no default is conditional on another key, so each key is compared with its own default.
*/
export function minimalBody(config: CheckoutConfig): Record<string, unknown> {
  const body: Plain = { name: config.name };
  if (config.mode !== DEFAULTS.mode) body.mode = config.mode;
  body.charge = chargeBody(config.charge);
  for (const section of ["fields", "content", "branding", "customer", "surcharge", "wallets", "redirects", "receipt", "manage"] as const) {
    const kept = without(config[section], DEFAULTS[section]);
    if (kept !== undefined) body[section] = kept;
  }
  return body;
}
