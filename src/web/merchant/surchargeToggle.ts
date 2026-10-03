import type { CheckoutConfig } from "../../shared/config";
import type { PublicCheckout } from "../../shared/public";

/** What `GET /api/account/surcharge` says about the account behind a mode. */
export type SurchargeAccount = { available: boolean; enabled: boolean; displayPercent: string | null };

/** The reason given when the account's answer is missing or cannot be used. Asking again may help. */
export const UNREADABLE = "Couldn't read this account's surcharge settings.";

/**
 * The answer to use for a checkout in `mode`, from the last one that came in. Test and Live are two accounts,
 * so an answer about the other mode is no answer: undefined, the same as still asking. Null is "no answer came".
 */
export function accountAnswerFor(
  mode: CheckoutConfig["mode"], held: { mode: CheckoutConfig["mode"]; answer: SurchargeAccount | null } | null,
): SurchargeAccount | null | undefined {
  return held && held.mode === mode ? held.answer : undefined;
}

/** The account can surcharge and says how much at most: the only answer the switch can be turned on with. */
const usable = (account: SurchargeAccount | null): account is SurchargeAccount & { displayPercent: string } =>
  account !== null && account.available && account.enabled && account.displayPercent !== null;

/**
 * Whether the surcharge switch can be turned on, and the line under it: the most a card pays when it can, and
 * the reason when it cannot. `account` is null when the account could not be asked.
 */
export function surchargeToggleState(config: CheckoutConfig, account: SurchargeAccount | null): { canEnable: boolean; note: string } {
  // Going live would not help a subscription, so that is the reason it gets.
  if (config.charge.type === "subscription") return { canEnable: false, note: "Not available for subscriptions." };
  // The test account has a rate of its own, which is never shown: nothing is surcharged on a test checkout.
  if (config.mode === "test") return { canEnable: false, note: "Surcharging applies to live checkouts only. Switch this checkout to Live to turn it on." };
  if (!account || !account.available) return { canEnable: false, note: UNREADABLE };
  if (!account.enabled) return { canEnable: false, note: "This account isn't enrolled in Surcharge Plus or Premium." };
  if (!usable(account)) return { canEnable: false, note: UNREADABLE };
  return { canEnable: true, note: `Up to ${account.displayPercent}% on credit cards. Each card's rate can be lower, and debit cards are never surcharged.` };
}

/**
 * Turns surcharging on or off in a draft. What a card may be surcharged depends on where the customer is, so
 * turning it on also requires the billing address. Turning it off leaves the address as it is.
 */
export function applySurcharge(draft: CheckoutConfig, on: boolean): void {
  draft.surcharge.enabled = on;
  if (on) draft.fields.billingAddress = "required";
}

/**
 * Run after every edit. A checkout switched to Test, or changed to a subscription, cannot surcharge and could not
 * be saved with surcharging on, so it is turned off here. True when it was, so the editor can say so.
 */
export function settleSurcharge(draft: CheckoutConfig): boolean {
  if (!draft.surcharge.enabled) return false;
  if (draft.mode === "live" && draft.charge.type !== "subscription") return false;
  draft.surcharge.enabled = false;
  return true;
}

/**
 * What the preview's page is told about surcharging: the same thing the server tells a customer's page, and
 * only when a customer would be told it. Null in every other case, and then the page says nothing of it.
 */
export function previewSurcharge(config: CheckoutConfig, account: SurchargeAccount | null): PublicCheckout["surcharge"] {
  const applies = config.surcharge.enabled && config.mode === "live" && config.charge.type !== "subscription"
    && config.fields.billingAddress === "required";
  return applies && usable(account) ? { displayPercent: account.displayPercent } : null;
}
