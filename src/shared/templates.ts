import { parseConfig, type CheckoutConfig } from "./config";

/** Starting points for a checkout. The server seeds them as samples on a first run, and the builder offers them as templates. */
export type Template = {
  key: "invoice" | "order" | "donation" | "membership";
  label: string;
  /** One line a merchant reads when choosing a template. */
  description: string;
  /** A checkout configuration without a name. Validate it with parseConfig once it has one. */
  config: unknown;
};

export const TEMPLATES: Template[] = [
  {
    key: "invoice",
    label: "Invoice payment",
    description: "Collect a set amount for an invoice, with a billing address and a PO number.",
    config: {
      charge: { type: "fixed", amount: 48500, description: "Invoice 2026-1042" },
      fields: { company: "optional", billingAddress: "required", custom: [{ id: "po", label: "PO number", type: "text" }] },
      content: {
        headline: "Halvorsen Design Studio", description: "Brand identity, final installment",
        links: [{ label: "Terms", url: "https://example.com/terms" }],
      },
      branding: { color: "#1B2A4A", font: "Inter", layout: "centered" },
    },
  },
  {
    key: "order",
    label: "Product order",
    description: "Sell a list of items with tax and shipping, and take a shipping address.",
    config: {
      charge: {
        type: "items",
        items: [
          { name: "Stoneware mug", unitAmount: 2800, quantity: 2 },
          { name: "Linen tea towel", unitAmount: 1800, quantity: 1 },
        ],
        tax: 611, shipping: 700,
      },
      fields: { phone: "optional", billingAddress: "required", shippingAddress: "required" },
      content: {
        headline: "Fernwood Goods", description: "Order 5521",
        consents: [{ id: "terms", label: "I agree to the terms of sale", required: true }],
      },
      branding: { color: "#1F4D3A", font: "Source Serif 4", layout: "split" },
      customer: { offerSave: true },
    },
  },
  {
    key: "donation",
    label: "Donation",
    description: "Let supporters choose how much to give, with suggested amounts.",
    config: {
      charge: { type: "custom", minimum: 500, presets: [2500, 5000, 10000], description: "Autumn program fund" },
      fields: { billingAddress: "optional", custom: [{ id: "dedication", label: "Dedication", type: "text" }] },
      content: {
        headline: "Riverbend Arts Collective", description: "Your gift funds free workshops for local students.",
        blocks: [{ id: "tax", text: "Riverbend Arts Collective is a registered nonprofit. Donations are tax deductible." }],
        consents: [{ id: "news", label: "Send me occasional updates", required: false }],
        thankYou: "Thank you for your generosity. Your gift makes our free workshops possible.",
      },
      branding: { color: "#B4432E", font: "DM Sans", layout: "centered", corners: "pill" },
    },
  },
  {
    key: "membership",
    label: "Membership",
    description: "Charge a recurring fee for a membership or subscription.",
    config: {
      charge: { type: "subscription", amount: 2900, interval: "month", description: "Studio membership" },
      fields: { phone: "required" },
      content: {
        headline: "Northside Climbing", description: "Unlimited access, cancel any time.",
        consents: [{ id: "waiver", label: "I have read and accept the liability waiver", required: true }],
      },
      branding: { color: "#F2B705", font: "Manrope", theme: "dark", layout: "split" },
    },
  },
];

export type ParsedTemplate = Omit<Template, "config"> & { config: CheckoutConfig };

/**
 * The templates as whole checkouts: named by their label, with every default filled in. The first run's
 * samples, the builder's template picker and the tests all read them from here.
 */
export function parsedTemplates(): ParsedTemplate[] {
  return TEMPLATES.map((t) => {
    const parsed = parseConfig({ ...(t.config as object), name: t.label });
    if (!parsed.ok) throw new Error(`Template ${t.key} is invalid: ${JSON.stringify(parsed.errors)}`);
    return { key: t.key, label: t.label, description: t.description, config: parsed.config };
  });
}
