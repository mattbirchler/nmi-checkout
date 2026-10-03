import type { PublicCheckout } from "../../shared/public";
import type { FormValues } from "./formState";
import { Checkbox, Field, Select, shownError } from "./Field";

type Props = {
  fields: PublicCheckout["fields"]["custom"];
  values: FormValues;
  onChange: (patch: Partial<FormValues>) => void;
  errors: Record<string, string>;
  touched: ReadonlySet<string>;
};

export function CustomFields({ fields, values, onChange, errors, touched }: Props) {
  const set = (id: string, value: string | boolean) => onChange({ custom: { ...values.custom, [id]: value } });

  return (
    <div className="field-stack">
      {fields.map((f) => {
        const name = `custom.${f.id}`;
        const error = shownError(errors, touched, name);
        const value = values.custom[f.id];
        if (f.type === "checkbox") {
          return (
            <Checkbox
              key={f.id} label={f.label} name={name} required={f.required} error={error}
              checked={value === true} onChange={(checked) => set(f.id, checked)}
            />
          );
        }
        const text = typeof value === "string" ? value : "";
        return (
          <Field key={f.id} label={f.label} name={name} optional={!f.required} error={error}>
            {f.type === "dropdown" ? (
              <Select required={f.required} value={text} onChange={(e) => set(f.id, e.target.value)}>
                <option value="">Select</option>
                {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
              </Select>
            ) : (
              <input
                className="control" type="text" autoComplete="off" maxLength={500} required={f.required}
                value={text} onChange={(e) => set(f.id, e.target.value)}
              />
            )}
          </Field>
        );
      })}
    </div>
  );
}
