import type { PublicCheckout } from "../../shared/public";
import type { FormValues } from "./formState";
import { Field, shownError } from "./Field";

type Props = {
  fields: PublicCheckout["fields"];
  values: FormValues;
  onChange: (patch: Partial<FormValues>) => void;
  errors: Record<string, string>;
  touched: ReadonlySet<string>;
};

export function hasContactFields(fields: PublicCheckout["fields"]): boolean {
  return fields.email !== "off" || fields.phone !== "off" || fields.company !== "off";
}

export function hasOrderFields(fields: PublicCheckout["fields"]): boolean {
  return fields.poNumber !== "off" || fields.orderId !== "off";
}

/** The customer's own references for the payment: their purchase order, and the order it settles. */
export function OrderFields({ fields, values, onChange, errors, touched }: Props) {
  return (
    <div className="field-stack">
      {fields.orderId !== "off" && (
        <Field label="Order ID" name="orderId" optional={fields.orderId === "optional"} error={shownError(errors, touched, "orderId")}>
          <input
            className="control" type="text" autoComplete="off" spellCheck={false} autoCapitalize="none" autoCorrect="off"
            maxLength={50} required={fields.orderId === "required"}
            value={values.orderId} onChange={(e) => onChange({ orderId: e.target.value })}
          />
        </Field>
      )}
      {fields.poNumber !== "off" && (
        <Field label="PO number" name="poNumber" optional={fields.poNumber === "optional"} error={shownError(errors, touched, "poNumber")}>
          <input
            className="control" type="text" autoComplete="off" spellCheck={false} autoCapitalize="none" autoCorrect="off"
            maxLength={50} required={fields.poNumber === "required"}
            value={values.poNumber} onChange={(e) => onChange({ poNumber: e.target.value })}
          />
        </Field>
      )}
    </div>
  );
}

export function ContactFields({ fields, values, onChange, errors, touched }: Props) {
  return (
    <div className="field-stack">
      {fields.email !== "off" && (
        <Field label="Email" name="email" optional={fields.email === "optional"} error={shownError(errors, touched, "email")}>
          <input
            className="control" type="email" autoComplete="email" inputMode="email" spellCheck={false} autoCapitalize="none"
            maxLength={200} required={fields.email === "required"}
            value={values.email} onChange={(e) => onChange({ email: e.target.value })}
          />
        </Field>
      )}
      {fields.phone !== "off" && (
        <Field label="Phone" name="phone" optional={fields.phone === "optional"} error={shownError(errors, touched, "phone")}>
          <input
            className="control" type="tel" autoComplete="tel"
            maxLength={40} required={fields.phone === "required"}
            value={values.phone} onChange={(e) => onChange({ phone: e.target.value })}
          />
        </Field>
      )}
      {fields.company !== "off" && (
        <Field label="Company" name="company" optional={fields.company === "optional"} error={shownError(errors, touched, "company")}>
          <input
            className="control" type="text" autoComplete="organization" spellCheck={false} autoCapitalize="words" autoCorrect="off"
            maxLength={100} required={fields.company === "required"}
            value={values.company} onChange={(e) => onChange({ company: e.target.value })}
          />
        </Field>
      )}
    </div>
  );
}
