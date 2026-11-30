import { z } from "zod";
import { stateCode } from "./states";
import { MAX_CUSTOM_FIELDS, offeredWallets, type CheckoutConfig, type FieldError, type FieldMode } from "./config";

const text = (max: number) => z.string().trim().max(max).default("");
const address = z.object({
  address1: text(100), address2: text(100), city: text(60),
  // A state arrives as its code however it was typed. Text that is no state is kept, for the error to name.
  state: text(40).transform((typed) => stateCode(typed) ?? typed), zip: text(20), country: text(2),
}).default({});

export const payBodySchema = z.object({
  attemptId: z.string().uuid(),
  paymentToken: z.string().min(1).max(200).optional(),
  useSavedCard: z.boolean().default(false),
  /** The token is from Apple Pay or Google Pay, not a typed card. There is no name on a card to ask for. */
  wallet: z.boolean().default(false),
  saveCard: z.boolean().default(false),
  customAmount: z.number().optional(),
  /**
    The total the page showed the customer, in cents, before any surcharge. It is only ever compared with the
    server's own total, never charged: a difference means the checkout changed after the page loaded.
  */
  expectedTotal: z.number().int().min(0).max(99_999_999),
  /** The surcharge the page showed the customer, in cents. The server charges it only if its own quote agrees. */
  surcharge: z.number().int().min(0).max(99_999_999).default(0),
  /** The first digits of a newly entered card, from tokenization. Used to quote the surcharge, never stored. */
  bin: z.string().regex(/^\d{6,8}$/).optional(),
  card: z.object({ brand: z.string().max(20), last4: z.string().regex(/^\d{4}$/) }).optional(),
  name: text(100), email: text(200), phone: text(40), company: text(100),
  poNumber: text(50), orderId: text(50),
  billing: address, shipping: address,
  /** Values for the checkout's custom fields, by field id. Never more of them than a checkout can have fields. */
  custom: z.record(z.string(), z.union([z.string().max(500), z.boolean()]))
    .refine((values) => Object.keys(values).length <= MAX_CUSTOM_FIELDS, "Too many custom fields").default({}),
  consents: z.array(z.string().max(40)).max(10).default([]),
});
export type PayBody = z.infer<typeof payBodySchema>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^[+()\-.\s\d]{7,}$/;

export function validateSubmission(
  config: Pick<CheckoutConfig, "fields" | "content" | "customer"> & Partial<Pick<CheckoutConfig, "charge" | "surcharge" | "wallets">>,
  body: PayBody,
  hasSavedCard: boolean,
): FieldError[] {
  const errors: FieldError[] = [];
  const add = (field: string, message: string) => errors.push({ field, message });
  const check = (mode: FieldMode, field: string, value: string, label: string, pattern?: RegExp) => {
    if (mode === "off") return;
    if (!value) { if (mode === "required") add(field, `Enter your ${label}`); return; }
    if (pattern && !pattern.test(value)) add(field, `Enter a valid ${label}`);
  };

  if (!body.name && !body.wallet) add("name", "Enter the name on the card");
  check(config.fields.email, "email", body.email, "email address", EMAIL);
  check(config.fields.phone, "phone", body.phone, "phone number", PHONE);
  check(config.fields.company, "company", body.company, "company name");
  check(config.fields.poNumber, "poNumber", body.poNumber, "PO number");
  check(config.fields.orderId, "orderId", body.orderId, "order ID");

  for (const kind of ["billing", "shipping"] as const) {
    const mode = config.fields[`${kind}Address`];
    if (mode === "off") continue;
    const a = body[kind];
    const started = Boolean(a.address1 || a.city || a.state || a.zip);
    if (mode === "optional" && !started) continue;
    if (!a.address1) add(`${kind}.address1`, "Enter a street address");
    if (!a.city) add(`${kind}.city`, "Enter a city");
    if (!a.state) add(`${kind}.state`, "Enter a state");
    else if (!stateCode(a.state)) add(`${kind}.state`, "Enter a US state, like KS or Kansas");
    if (!a.zip) add(`${kind}.zip`, "Enter a ZIP code");
  }

  // The page sends a value only for a field it drew. One for a field this checkout does not have means the
  // page is showing an older version of it, and the value has nowhere to go.
  const customIds = new Set(config.fields.custom.map((f) => f.id));
  if (Object.keys(body.custom).some((id) => !customIds.has(id)))
    add("custom", "This checkout has changed. Reload the page to see the latest details.");

  for (const f of config.fields.custom) {
    const v = body.custom[f.id];
    if (f.type === "checkbox") {
      if (f.required && v !== true) add(`custom.${f.id}`, "This box must be checked");
      continue;
    }
    const s = typeof v === "string" ? v.trim() : "";
    if (!s) { if (f.required) add(`custom.${f.id}`, `Enter ${f.label}`); continue; }
    if (f.type === "dropdown" && !f.options.includes(s)) add(`custom.${f.id}`, "Choose one of the options");
  }

  for (const c of config.content.consents) {
    if (c.required && !body.consents.includes(c.id)) add(`consents.${c.id}`, "Please check this box to continue");
  }

  const token = Boolean(body.paymentToken);
  const saved = body.useSavedCard && hasSavedCard;
  if (token === saved) add("payment", "Enter your card details");
  // The page draws a wallet button only where the checkout offers one. A wallet payment from anywhere else is refused.
  else if (body.wallet && (saved || !config.charge || !config.surcharge || !config.wallets || !offeredWallets({ charge: config.charge, surcharge: config.surcharge, wallets: config.wallets }).length))
    add("payment", "This checkout doesn't take Apple Pay or Google Pay. Pay with a card instead.");

  return errors;
}
