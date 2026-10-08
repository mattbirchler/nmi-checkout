import { useEffect, useState } from "react";
import { isWebUrl, type CheckoutConfig } from "../../../shared/config";
import { completeLinkUrl } from "../linkUrl";
import type { CheckoutEditor } from "../useCheckoutEditor";
import { Field, SelectField, Toggle } from "./controls";
import { merchantApi, type PortalSummary } from "../api";

const EMAIL_REQUIRED = "Email is required while this is on, so there is somewhere to send it.";

/** One line for the section's header. */
export function describeAfter(config: CheckoutConfig): string {
  const parts = [
    config.receipt.email ? "Emails a receipt" : "",
    config.redirects.successUrl ? "sends customers to your page" : config.manage.portalId ? "shows a receipt page, with a manage link" : "shows a receipt page",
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

/**
  For a subscription checkout: whether its subscribers get a link to a subscription portal, and which one.
  Only portals in the checkout's own mode can be chosen, since a portal manages one account's subscriptions.
*/
function PortalPicker({ editor }: { editor: CheckoutEditor }) {
  const config = editor.config!;
  // undefined: loading. null: the list could not be loaded.
  const [portals, setPortals] = useState<PortalSummary[] | null | undefined>(undefined);
  useEffect(() => {
    let current = true;
    merchantApi.listPortals().then((p) => { if (current) setPortals(p); }, () => { if (current) setPortals(null); });
    return () => { current = false; };
  }, []);

  const usable = (portals ?? []).filter((p) => p.config.mode === config.mode);
  const chosen = config.manage.portalId;
  const none = portals !== undefined && usable.length === 0;
  const hint = portals === null ? "Your portals could not be loaded. Reload the page to try again."
    : none ? `Make a ${config.mode === "live" ? "live " : ""}subscription portal first, from the checkouts page.`
    : "Adds a link on the receipt to a subscription portal, where they can change plan, update their card or cancel.";
  return (
    <>
      <Toggle
        label="Let subscribers manage their subscription" value={chosen !== null} hint={hint}
        error={editor.errorFor("manage.portalId")} disabled={chosen === null && usable.length === 0}
        onChange={(on) => editor.update((draft) => { draft.manage.portalId = on ? usable[0]?.id ?? null : null; })}
      />
      {chosen !== null && usable.length > 1 ? (
        <SelectField
          label="Portal" value={chosen} options={usable.map((p) => ({ value: p.id, label: p.config.name }))}
          onChange={(id) => editor.update((draft) => { draft.manage.portalId = id; })}
        />
      ) : null}
    </>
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
      {editor.config!.charge.type === "subscription" ? <PortalPicker editor={editor} /> : null}
    </div>
  );
}
