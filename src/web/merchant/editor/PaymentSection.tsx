import { useState } from "react";
import type { CheckoutConfig } from "../../../shared/config";
import { applySurcharge, surchargeToggleState, UNREADABLE } from "../surchargeToggle";
import type { CheckoutEditor } from "../useCheckoutEditor";
import { Toggle } from "./controls";

/** Said by the switch, and in its section's header, when an edit elsewhere has just turned surcharging off. */
export const SURCHARGE_TURNED_OFF = "Surcharging was turned off";

const BILLING_REQUIRED = "Billing address is required while this is on, because the surcharge depends on where the customer is.";
const CHECKING = "Checking this account's surcharge settings";

/** One line for the section's header. */
export function describePayment(config: CheckoutConfig, surchargeTurnedOff = false): string {
  const extras = [
    config.customer.offerSave ? "the option to save it" : "",
    config.surcharge.enabled ? "a credit card surcharge" : "",
  ].filter(Boolean);
  const text = extras.length ? `Card, with ${extras.join(" and ")}` : "Card";
  return surchargeTurnedOff ? `${text}. ${SURCHARGE_TURNED_OFF}` : text;
}

const CheckIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
    <path d="M2.75 6.5l2.25 2.25 4.25-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const NoneIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" data-kind="none">
    <path d="M3 6h6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

/**
 * The surcharge switch. It can be turned on only where a surcharge could apply, and says why when it cannot.
 * It can always be turned off.
 */
function SurchargeSetting({ editor }: { editor: CheckoutEditor }) {
  const config = editor.config!;
  const on = config.surcharge.enabled;
  const account = editor.surchargeAccount;
  // Only a live checkout that is not a subscription waits on the account: the others have their answer already.
  const state = surchargeToggleState(config, account ?? null);
  const asking = account === undefined && config.mode === "live" && config.charge.type !== "subscription";
  const note = asking ? CHECKING : state.note;
  // Asking again may help: no answer came, or one that could not be used.
  const noAnswer = !asking && state.note === UNREADABLE;
  // Said once, to a screen reader, when the switch changes something outside itself.
  const [said, setSaid] = useState("");

  function change(next: boolean) {
    const changesBilling = next && config.fields.billingAddress !== "required";
    editor.update((draft) => applySurcharge(draft, next));
    setSaid(changesBilling ? BILLING_REQUIRED : "");
  }

  return (
    <div className="ed-surcharge" data-on={on ? "" : undefined}>
      <Toggle
        label="Add a surcharge on credit cards" value={on} disabled={!on && (asking || !state.canEnable)}
        error={editor.errorFor("surcharge.enabled")} onChange={change}
        hint={editor.surchargeTurnedOff ? <><span className="ed-surcharge-off">{SURCHARGE_TURNED_OFF}.</span> {note}</> : note}
      />
      {noAnswer ? (
        <button type="button" className="ed-surcharge-retry" onClick={editor.retrySurchargeAccount}>Try again</button>
      ) : null}
      {on ? (
        <ul className="ed-surcharge-effects">
          {/* On, on an account that cannot surcharge (or cannot say): the checkout is as it was, and customers pay no more. */}
          {asking ? null : state.canEnable
            ? <li><CheckIcon />Customers see the surcharge before they pay.</li>
            : <li><NoneIcon />Customers are not surcharged until this is resolved.</li>}
          <li><CheckIcon />{BILLING_REQUIRED}</li>
        </ul>
      ) : null}
      {/* The one announcer here: that the account is being asked, then what turning the switch on changed elsewhere. */}
      <p className="visually-hidden" role="status">{asking ? CHECKING : on ? said : ""}</p>
    </div>
  );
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
      <SurchargeSetting editor={editor} />
    </div>
  );
}
