import { z } from "zod";

export const FONTS = ["Inter", "DM Sans", "Manrope", "IBM Plex Sans", "Source Serif 4"] as const;

const cents = z.number().int().min(0).max(99_999_999);
const text = (max: number) => z.string().trim().max(max);

const isWebUrl = (value: string) => {
  try { return ["http:", "https:"].includes(new URL(value).protocol); } catch { return false; }
};
const IMAGE_DATA_URL = /^data:image\/(png|jpeg|webp|gif|svg\+xml)[;,]/i;

const fieldMode = z.enum(["off", "optional", "required"]);
export type FieldMode = z.infer<typeof fieldMode>;

const charge = z.discriminatedUnion("type", [
  z.object({ type: z.literal("fixed"), amount: cents.min(1), description: text(200).default("") }),
  z.object({
    type: z.literal("items"),
    items: z.array(z.object({
      name: text(120).min(1),
      unitAmount: cents,
      quantity: z.number().int().min(1).max(999),
    })).min(1).max(50),
    tax: cents.default(0),
    shipping: cents.default(0),
  }),
  z.object({
    type: z.literal("custom"),
    minimum: cents.min(1).default(100),
    presets: z.array(cents.min(1)).max(6).default([]),
    description: text(200).default(""),
  }),
  z.object({
    type: z.literal("subscription"),
    amount: cents.min(1),
    interval: z.enum(["week", "month", "year"]),
    payments: z.number().int().min(0).max(999).default(0), // 0 means until cancelled
    description: text(200).default(""),
  }),
]);
export type Charge = z.infer<typeof charge>;

const customField = z.object({
  id: z.string().regex(/^[a-z0-9_]{1,40}$/),
  label: text(120).min(1),
  type: z.enum(["text", "dropdown", "checkbox"]),
  options: z.array(text(80).min(1)).max(30).default([]),
  required: z.boolean().default(false),
});

const fields = z.object({
  email: fieldMode.default("required"),
  phone: fieldMode.default("off"),
  company: fieldMode.default("off"),
  billingAddress: fieldMode.default("off"),
  shippingAddress: fieldMode.default("off"),
  custom: z.array(customField).max(10).default([]),
}).default({});

const content = z.object({
  headline: text(120).default(""),
  description: text(1000).default(""),
  blocks: z.array(z.object({ id: z.string().min(1).max(40), text: text(2000).min(1) })).max(6).default([]),
  consents: z.array(z.object({
    id: z.string().regex(/^[a-z0-9_]{1,40}$/),
    label: text(300).min(1),
    required: z.boolean().default(true),
  })).max(4).default([]),
  links: z.array(z.object({ label: text(60).min(1), url: z.string().max(500).refine(isWebUrl, "Links must start with http:// or https://") })).max(4).default([]),
  thankYou: text(500).default("Thank you. Your payment was received."),
}).default({});

const branding = z.object({
  // An http(s) URL or an image data URL. Anything else (javascript:, data:text/html) could run code in the page.
  logo: z.string().max(700_000)
    .refine((v) => isWebUrl(v) || IMAGE_DATA_URL.test(v), "The logo must be an image")
    .nullable().default(null),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#0B5FFF"),
  font: z.enum(FONTS).default("Inter"),
  corners: z.enum(["sharp", "rounded", "pill"]).default("rounded"),
  theme: z.enum(["light", "dark"]).default("light"),
  layout: z.enum(["split", "centered", "compact"]).default("split"),
}).default({});

export const checkoutConfigSchema = z.object({
  name: text(80).min(1),
  mode: z.enum(["test", "live"]).default("test"),
  charge,
  fields,
  content,
  branding,
  customer: z.object({
    vaultId: z.string().trim().min(1).max(64).nullable().default(null),
    offerSave: z.boolean().default(false),
  }).default({}),
  surcharge: z.object({ enabled: z.boolean().default(false) }).default({}),
}).superRefine((c, ctx) => {
  const issue = (path: (string | number)[], message: string) =>
    ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });

  if (c.surcharge.enabled && c.mode === "test")
    issue(["surcharge", "enabled"], "Surcharging requires a live checkout");
  if (c.surcharge.enabled && c.charge.type === "subscription")
    issue(["surcharge", "enabled"], "Surcharging is not available for subscriptions yet");

  if (c.charge.type === "custom") {
    const min = c.charge.minimum;
    c.charge.presets.forEach((p, i) => {
      if (p < min) issue(["charge", "presets", i], "Preset is below the minimum amount");
    });
  }

  const unique = (items: { id: string }[], path: string[], what: string) => {
    const ids = new Set<string>();
    items.forEach((item, i) => {
      if (ids.has(item.id)) issue([...path, i, "id"], `${what} ids must be unique`);
      ids.add(item.id);
    });
  };
  unique(c.content.consents, ["content", "consents"], "Consent");
  unique(c.content.blocks, ["content", "blocks"], "Block");

  const seen = new Set<string>();
  c.fields.custom.forEach((f, i) => {
    if (seen.has(f.id)) issue(["fields", "custom", i, "id"], "Custom field ids must be unique");
    seen.add(f.id);
    if (f.type === "dropdown" && f.options.length === 0)
      issue(["fields", "custom", i, "options"], "A dropdown needs at least one option");
  });
});

export type CheckoutConfig = z.infer<typeof checkoutConfigSchema>;
export type FieldError = { field: string; message: string };

export function parseConfig(input: unknown):
  | { ok: true; config: CheckoutConfig }
  | { ok: false; errors: FieldError[] } {
  const r = checkoutConfigSchema.safeParse(input);
  if (r.success) return { ok: true, config: r.data };
  return {
    ok: false,
    errors: r.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
  };
}
