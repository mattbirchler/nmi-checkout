import { z } from "zod";
import { stateCode } from "./states";

export const FONTS = ["Inter", "DM Sans", "Manrope", "IBM Plex Sans", "Source Serif 4"] as const;

/*
  The builder shows these messages under the control that caused them, so the ones a merchant can reach by
  typing are written out in plain language rather than left to the validator's own wording.
*/
const amountType = { invalid_type_error: "Enter an amount", required_error: "Enter an amount" };
const cents = z.number(amountType).int("Enter an amount in dollars and cents").min(0, "Enter an amount").max(99_999_999, "That amount is too large");
/** An amount that is charged on its own, so it cannot be nothing. */
const price = cents.min(1, "Enter an amount greater than zero");
export const text = (max: number) => z.string().trim().max(max, `Use ${max} characters or fewer`);

export const isWebUrl = (value: string) => {
  try { return ["http:", "https:"].includes(new URL(value).protocol); } catch { return false; }
};
const IMAGE_DATA_URL = /^data:image\/(png|jpeg|webp|gif|svg\+xml)[;,]/i;

/** A link the merchant typed, or none. An emptied box is none. */
export const optionalLink = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z.string().trim().max(500, "Use 500 characters or fewer").refine(isWebUrl, "Enter a link that starts with https://").nullable(),
).default(null);

export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const PHONE = /^[+()\-.\s\d]{7,}$/;

/** One of the customer's details, as the merchant already knows it. Left out or empty, the customer types it. */
const detail = (max: number) => z.string().trim().max(max, `Use ${max} characters or fewer`).optional();
const detailAddress = z.object({
  address1: detail(100), address2: detail(100), city: detail(60),
  // "KS" or "Kansas". Kept as the code.
  state: detail(40).refine((v) => !v || stateCode(v) !== null, "Enter a US state, like KS or Kansas")
    .transform((v) => (v ? stateCode(v) ?? v : v)),
  zip: detail(20),
}).optional();
/**
  What the merchant already knows about the customer this checkout is for. The page starts with these filled in,
  and the customer can change any of them. A detail whose field the checkout does not show is not sent to the page.
  Anyone who has the checkout's link can read them, so they belong only on a checkout made for one customer.
*/
const customerDetails = z.object({
  /** The name on the card. */
  name: detail(100),
  email: detail(200).refine((v) => !v || EMAIL.test(v), "Enter a valid email address"),
  phone: detail(40).refine((v) => !v || PHONE.test(v), "Enter a valid phone number"),
  company: detail(100),
  billing: detailAddress,
  shipping: detailAddress,
}).default({});
export type CustomerDetails = z.infer<typeof customerDetails>;

const fieldMode = z.enum(["off", "optional", "required"]);
export type FieldMode = z.infer<typeof fieldMode>;

const charge = z.discriminatedUnion("type", [
  z.object({ type: z.literal("fixed"), amount: price, description: text(200).default("") }),
  z.object({
    type: z.literal("items"),
    items: z.array(z.object({
      name: text(120).min(1, "Enter a name for this item"),
      unitAmount: cents,
      quantity: z.number({ invalid_type_error: "Enter a quantity", required_error: "Enter a quantity" })
        .int("Quantity must be a whole number").min(1, "Quantity must be at least 1").max(999, "Quantity can be at most 999"),
      /**
        Set on an item picked from the gateway's Product Manager. Its name, price and tax then follow the product:
        what is stored here is the copy from the last time it was read, used when the gateway cannot be asked.
      */
      sku: z.string().trim().min(1, "Enter a SKU").max(64).optional(),
      /** The product's own tax for one unit, in cents. Only a linked item has one. */
      unitTax: cents.optional(),
      /**
        What the gateway is told about the line, for cards that read line items (Level III). None of it is shown to
        the customer or changes what is charged. `productCode` is the merchant's own code for the item, and is the
        SKU of a linked item when left out. `taxAmount` is the part of the order's `tax` that is on this line.
      */
      productCode: text(64).optional(),
      commodityCode: text(12).optional(),
      unitOfMeasure: text(12).optional(),
      taxAmount: cents.optional(),
    })).min(1, "Add at least one item").max(50, "A checkout can have up to 50 items"),
    tax: cents.default(0),
    shipping: cents.default(0),
    /** The order is exempt from sales tax, which the gateway is told in place of a tax amount. */
    taxExempt: z.boolean().optional(),
    /** The 4 character code for the goods as a whole, from the merchant's processor. For Level III. */
    commodityCode: z.string().trim().length(4, "Enter the 4 character code from your processor").optional(),
  }),
  z.object({
    type: z.literal("custom"),
    minimum: price.default(100),
    presets: z.array(price).max(6, "You can have up to 6 preset amounts").default([]),
    description: text(200).default(""),
  }),
  z.object({
    type: z.literal("subscription"),
    amount: price,
    interval: z.enum(["week", "month", "year"]),
    // 0 means until cancelled
    payments: z.number({ invalid_type_error: "Enter a number of payments" })
      .int("Enter a whole number of payments").min(0, "Enter a number of payments").max(999, "A subscription can have at most 999 payments")
      .default(0),
    description: text(200).default(""),
  }),
]);
export type Charge = z.infer<typeof charge>;

/** The most custom fields a checkout can have, and so the most custom values a payment can carry. */
export const MAX_CUSTOM_FIELDS = 10;

const customField = z.object({
  id: z.string().regex(/^[a-z0-9_]{1,40}$/),
  label: text(120).min(1, "Enter a label for this field"),
  type: z.enum(["text", "dropdown", "checkbox"]),
  options: z.array(text(80).min(1, "Enter some text for this option")).max(30, "A dropdown can have up to 30 options").default([]),
  required: z.boolean().default(false),
});

const fields = z.object({
  email: fieldMode.default("required"),
  phone: fieldMode.default("off"),
  company: fieldMode.default("off"),
  /** The customer's own references for the payment. The gateway files them as the sale's PO number and order ID. */
  poNumber: fieldMode.default("off"),
  orderId: fieldMode.default("off"),
  billingAddress: fieldMode.default("off"),
  shippingAddress: fieldMode.default("off"),
  custom: z.array(customField).max(MAX_CUSTOM_FIELDS, `You can have up to ${MAX_CUSTOM_FIELDS} custom fields`).default([]),
}).default({});

const content = z.object({
  headline: text(120).default(""),
  description: text(1000).default(""),
  blocks: z.array(z.object({ id: z.string().min(1).max(40), text: text(2000).min(1, "Enter some text, or remove this block") }))
    .max(6, "You can have up to 6 text blocks").default([]),
  consents: z.array(z.object({
    id: z.string().regex(/^[a-z0-9_]{1,40}$/),
    label: text(300).min(1, "Enter a label for this checkbox"),
    required: z.boolean().default(true),
  })).max(4, "You can have up to 4 checkboxes").default([]),
  links: z.array(z.object({
    label: text(60).min(1, "Enter a label for this link"),
    // http is accepted as well, but the message names the one a merchant should be using.
    url: z.string().max(500, "Use 500 characters or fewer").refine(isWebUrl, "Enter a link that starts with https://"),
  })).max(4, "You can have up to 4 links").default([]),
  thankYou: text(500).default("Thank you. Your payment was received."),
}).default({});

export const branding = z.object({
  // An http(s) URL or an image data URL. Anything else (javascript:, data:text/html) could run code in the page.
  logo: z.string().max(700_000, "That image is too large. Use one under 400 KB.")
    .refine((v) => isWebUrl(v) || IMAGE_DATA_URL.test(v), "The logo must be an image")
    .nullable().default(null),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Enter a color like #0F62FE").default("#0B5FFF"),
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
    details: customerDetails,
  }).default({}),
  /**
    The merchant's own order ID and the customer's PO number, when the merchant already knows them. They go to
    the gateway with the sale and come back on the receipt. Each is either set here or asked for on the page
    (`fields.orderId`, `fields.poNumber`), never both.
  */
  references: z.object({ orderId: text(50).default(""), poNumber: text(50).default("") }).default({}),
  surcharge: z.object({ enabled: z.boolean().default(false) }).default({}),
  /**
    Where the customer goes when they leave the page. With a success link they are sent there after paying, in
    place of this site's receipt. A cancel link puts a way back to the merchant on the checkout page.
  */
  redirects: z.object({ successUrl: optionalLink, cancelUrl: optionalLink }).default({}),
  /**
    The wallet buttons the checkout offers beside the card fields. Each is drawn only where it can work: Apple
    Pay needs the checkout's domain registered with the gateway account, and neither is offered on a
    subscription or where a surcharge applies (see `offeredWallets`).
  */
  wallets: z.object({ applePay: z.boolean().default(true), googlePay: z.boolean().default(true) }).default({}),
  /** `email`: the gateway emails the customer its own receipt for the payment. */
  receipt: z.object({ email: z.boolean().default(false) }).default({}),
  /** The subscription portal this checkout's subscribers manage their subscription in, when it has one. */
  manage: z.object({ portalId: z.string().trim().max(40).nullable().default(null) }).default({}),
}).superRefine((c, ctx) => {
  const issue = (path: (string | number)[], message: string) =>
    ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });

  if (c.surcharge.enabled && c.mode === "test")
    issue(["surcharge", "enabled"], "Surcharging requires a live checkout");
  if (c.surcharge.enabled && c.charge.type === "subscription")
    issue(["surcharge", "enabled"], "Surcharging is not available for subscriptions.");
  // What a card may be surcharged depends on where the customer is, so the address has to be there.
  if (c.surcharge.enabled && c.fields.billingAddress !== "required")
    issue(["fields", "billingAddress"], "Surcharging needs a required billing address");

  // A receipt has to be sent somewhere.
  if (c.receipt.email && c.fields.email !== "required")
    issue(["fields", "email"], "Emailing a receipt needs a required email address");

  if (c.manage.portalId && c.charge.type !== "subscription")
    issue(["manage", "portalId"], "Only a subscription checkout can link to a portal");

  // The same two limits the server applies when it computes what to charge.
  if (c.charge.type === "items") {
    const total = c.charge.items.reduce((sum, item) => sum + (item.unitAmount + (item.unitTax ?? 0)) * item.quantity, 0)
      + c.charge.tax + c.charge.shipping;
    if (total < 1) issue(["charge", "items"], "The total must be more than zero");
    if (total > 99_999_999) issue(["charge", "items"], "The total is too large");

    // The tax named for each line is part of the order's tax, so together they cannot come to more than it.
    const onLines = c.charge.items.reduce((sum, item) => sum + (item.taxAmount ?? 0), 0);
    if (onLines > c.charge.tax) issue(["charge", "tax"], "The tax on the items adds up to more than the order's tax");
    if (c.charge.taxExempt && (c.charge.tax > 0 || c.charge.items.some((item) => item.unitTax)))
      issue(["charge", "taxExempt"], "A tax exempt order cannot have tax");
  }

  if (c.references.orderId && c.fields.orderId !== "off")
    issue(["references", "orderId"], "Turn off the order ID field to set the order ID yourself");
  if (c.references.poNumber && c.fields.poNumber !== "off")
    issue(["references", "poNumber"], "Turn off the PO number field to set the PO number yourself");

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

export type Wallet = "apple-pay" | "google-pay";

/**
  The wallets a checkout's page may draw. None on a subscription, whose later charges need a card kept on file.
  None where a surcharge is switched on either: a wallet shows the customer one total to approve, before the
  card inside it is known, and a surcharge added afterwards would charge them more than they approved.
*/
export function offeredWallets(config: Pick<CheckoutConfig, "charge" | "surcharge" | "wallets">): Wallet[] {
  if (config.charge.type === "subscription" || config.surcharge.enabled) return [];
  return [...(config.wallets.applePay ? ["apple-pay" as const] : []), ...(config.wallets.googlePay ? ["google-pay" as const] : [])];
}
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
