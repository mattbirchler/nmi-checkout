import type { PublicCheckout } from "../../shared/public";
import type { FormValues } from "./formState";
import { Checkbox, shownError } from "./Field";

type Props = {
  consents: PublicCheckout["content"]["consents"];
  values: FormValues;
  onChange: (patch: Partial<FormValues>) => void;
  errors: Record<string, string>;
  touched: ReadonlySet<string>;
};

export function Consents({ consents, values, onChange, errors, touched }: Props) {
  const toggle = (id: string, checked: boolean) =>
    onChange({ consents: checked ? [...values.consents, id] : values.consents.filter((c) => c !== id) });

  return (
    <div className="check-stack" role="group" aria-label="Agreements">
      {consents.map((c) => (
        <Checkbox
          key={c.id} label={c.label} name={`consents.${c.id}`} required={c.required}
          error={shownError(errors, touched, `consents.${c.id}`)}
          checked={values.consents.includes(c.id)} onChange={(checked) => toggle(c.id, checked)}
        />
      ))}
    </div>
  );
}
