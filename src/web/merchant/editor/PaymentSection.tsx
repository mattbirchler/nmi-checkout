import type { CheckoutConfig } from "../../../shared/config";
import type { CheckoutEditor } from "../useCheckoutEditor";
import { Toggle } from "./controls";

/** One line for the section's header. */
export const describePayment = (config: CheckoutConfig): string =>
  (config.customer.offerSave ? "Card, with the option to save it" : "Card");

/** Why the surcharge switch cannot be turned on. Surcharging itself arrives in a later phase. */
function surchargeNote(config: CheckoutConfig): string {
  if (config.mode === "test") return "Requires a live account with Surcharge Plus or Premium";
  if (config.charge.type === "subscription") return "Not available for subscriptions yet";
  return "Available once surcharging is switched on for this demo";
}

/** "Payment options": what a customer can do with their card besides pay. */
export function PaymentSection({ editor }: { editor: CheckoutEditor }) {
  const config = editor.config!;
  return (
    <div className="ed-stack ed-switches">
      <Toggle
        label="Let customers save their card" value={config.customer.offerSave} error={editor.errorFor("customer.offerSave")}
        hint="Adds a checkbox for saving the card to the checkout. A returning customer's saved card is passed in through the API."
        onChange={(offerSave) => editor.update((draft) => { draft.customer.offerSave = offerSave; })}
      />
      <Toggle
        label="Add a surcharge on credit cards" value={config.surcharge.enabled} disabled
        hint={surchargeNote(config)} onChange={() => {}}
      />
    </div>
  );
}
