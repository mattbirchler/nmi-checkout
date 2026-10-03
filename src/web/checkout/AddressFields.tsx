import type { Address, FormValues } from "./formState";
import { Field, Select, shownError } from "./Field";
import { US_STATES } from "./states";

type Props = {
  kind: "billing" | "shipping";
  /** False when the address as a whole is optional. */
  required: boolean;
  values: FormValues;
  onChange: (patch: Partial<FormValues>) => void;
  errors: Record<string, string>;
  touched: ReadonlySet<string>;
};

export function AddressFields({ kind, required, values, onChange, errors, touched }: Props) {
  const address = values[kind];
  const set = (patch: Partial<Address>) => onChange({ [kind]: { ...address, ...patch } });
  const error = (part: keyof Address) => shownError(errors, touched, `${kind}.${part}`);

  return (
    <div className="field-stack address-fields">
      <Field label="Street address" name={`${kind}.address1`} error={error("address1")}>
        <input
          className="control" type="text" autoComplete={`${kind} address-line1`} spellCheck={false} autoCapitalize="words" autoCorrect="off" maxLength={100} required={required}
          value={address.address1} onChange={(e) => set({ address1: e.target.value })}
        />
      </Field>
      <Field label="Apartment, suite, etc." name={`${kind}.address2`} optional>
        <input
          className="control" type="text" autoComplete={`${kind} address-line2`} spellCheck={false} autoCapitalize="words" autoCorrect="off" maxLength={100}
          value={address.address2} onChange={(e) => set({ address2: e.target.value })}
        />
      </Field>
      <div className="field-row">
        <Field label="City" name={`${kind}.city`} error={error("city")}>
          <input
            className="control" type="text" autoComplete={`${kind} address-level2`} spellCheck={false} autoCapitalize="words" autoCorrect="off" maxLength={60} required={required}
            value={address.city} onChange={(e) => set({ city: e.target.value })}
          />
        </Field>
        <Field label="State" name={`${kind}.state`} error={error("state")}>
          <Select
            autoComplete={`${kind} address-level1`} required={required}
            value={address.state} onChange={(e) => set({ state: e.target.value })}
          >
            <option value="">Select</option>
            {US_STATES.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
          </Select>
        </Field>
        <Field label="ZIP code" name={`${kind}.zip`} error={error("zip")}>
          <input
            className="control" type="text" inputMode="numeric" autoComplete={`${kind} postal-code`} spellCheck={false} autoCapitalize="characters" autoCorrect="off" maxLength={10} required={required}
            value={address.zip} onChange={(e) => set({ zip: e.target.value })}
          />
        </Field>
      </div>
    </div>
  );
}
