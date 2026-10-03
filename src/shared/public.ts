import type { CheckoutConfig } from "./config";

export type SavedCard = { brand: string | null; last4: string; exp: string | null };

export type PublicCheckout = {
  id: string;
  mode: CheckoutConfig["mode"];
  tokenizationKey: string | null;
  savedCard: SavedCard | null;
  charge: CheckoutConfig["charge"];
  fields: CheckoutConfig["fields"];
  content: CheckoutConfig["content"];
  branding: CheckoutConfig["branding"];
  offerSave: boolean;
};

export function toPublicCheckout(
  id: string, config: CheckoutConfig, tokenizationKey: string | null, savedCard: SavedCard | null,
): PublicCheckout {
  return {
    id, mode: config.mode, tokenizationKey, savedCard,
    charge: config.charge, fields: config.fields, content: config.content, branding: config.branding,
    offerSave: config.customer.offerSave,
  };
}
