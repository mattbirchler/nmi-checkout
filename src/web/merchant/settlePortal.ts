import type { CheckoutConfig } from "../../shared/config";

/**
  Keeps a checkout's portal only where it can have one. A portal is for a subscription, and belongs to one
  mode's account, so an edit that makes the checkout something else, or moves it to the other mode, lets go of
  it. Without this the next save would be refused for a setting the merchant cannot see.
*/
export function settlePortal(before: CheckoutConfig, next: CheckoutConfig): void {
  if (!next.manage.portalId) return;
  if (next.charge.type !== "subscription" || next.mode !== before.mode) next.manage.portalId = null;
}
