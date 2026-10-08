import { useEffect, useState } from "react";
import { isWebUrl, type CheckoutConfig } from "../../../shared/config";
import { completeLinkUrl } from "../linkUrl";
import type { CheckoutEditor } from "../useCheckoutEditor";
import { Field, Toggle } from "./controls";

const EMAIL_REQUIRED = "Email is required while this is on, so there is somewhere to send it.";

/** One line for the section's header. */
export function describeAfter(config: CheckoutConfig): string {
  const parts = [
    config.receipt.email ? "Emails a receipt" : "",
    config.redirects.successUrl ? "sends customers to your page" : "shows a receipt page",
    config.redirects.cancelUrl ? "has a cancel link" : "",
  ].filter(Boolean);
  const text = parts.join(", ");
  return text[0]!.toUpperCase() + text.slice(1);
}

/**
 * A box for one optional link. What is typed is kept here until it is a whole address, so a half-typed one
 * never blocks the rest of the checkout from saving. Leaving the box completes "example.com/thanks" and hands
 * over whatever is there, so an address that will not do is refused where the merchant can see why.
 */
export function LinkField({ label, hint, placeholder, value, error, onChange }: {
  label: string; hint: string; placeholder: string; value: string | null; error?: string;
  onChange: (value: string | null) => void;
}) {
  const [text, setText] = useState(value ?? "");
  // The saved link changed from outside this box: another tab's edit, or the checkout being loaded.
  useEffect(() => { setText((typed) => (completeLinkUrl(typed) === (value ?? "") ? typed : value ?? "")); }, [value]);

  function type(next: string) {
    setText(next);
    const whole = next.trim();
    if (!whole) onChange(null);
    else if (isWebUrl(whole)) onChange(whole);
  }
  function leave() {
    const whole = completeLinkUrl(text);
    if (whole !== text) setText(whole);
    if (whole !== (value ?? "")) onChange(whole || null);
  }

  return (
    <Field label={label} hint={hint} error={error}>
      {({ id, describedBy, invalid }) => (
        <input
          className="ed-input" type="url" inputMode="url" id={id} value={text} placeholder={placeholder} maxLength={500}
          autoComplete="off" spellCheck={false} autoCapitalize="none" aria-invalid={invalid} aria-describedby={describedBy}
          onChange={(e) => type(e.target.value)} onBlur={leave}
        />
      )}
    </Field>
  );
}

/** "After payment": where a customer ends up once they have paid, or decided not to. */
export function AfterSection({ editor }: { editor: CheckoutEditor }) {
  const { redirects, receipt } = editor.config!;
  return (
    <div className="ed-stack">
      <Toggle
        label="Email customers a receipt" value={receipt.email} error={editor.errorFor("receipt.email")}
        hint={receipt.email ? `The gateway sends its receipt to the customer's email address. ${EMAIL_REQUIRED}` : "The gateway sends its receipt to the customer's email address."}
        onChange={(on) => editor.update((draft) => {
          draft.receipt.email = on;
          if (on) draft.fields.email = "required";
        })}
      />
      <LinkField
        label="Success link" placeholder="https://example.com/thanks" value={redirects.successUrl}
        error={editor.errorFor("redirects.successUrl")}
        hint="Optional. Customers go here after paying, in place of the receipt page. The payment's ID is added to the address."
        onChange={(url) => editor.update((draft) => { draft.redirects.successUrl = url; })}
      />
      <LinkField
        label="Cancel link" placeholder="https://example.com/cart" value={redirects.cancelUrl}
        error={editor.errorFor("redirects.cancelUrl")}
        hint="Optional. Adds a link on the checkout for customers who decide not to pay."
        onChange={(url) => editor.update((draft) => { draft.redirects.cancelUrl = url; })}
      />
    </div>
  );
}
