import { cloneElement, useId, type ReactElement, type ReactNode, type SelectHTMLAttributes } from "react";

/** A field's error, once the customer has left the field or tried to pay. */
export function shownError(errors: Record<string, string>, touched: ReadonlySet<string>, name: string): string | undefined {
  return touched.has(name) ? errors[name] : undefined;
}

/** What Field sets on the control it wraps. `data-field` is how the page finds a control by its field path. */
type ControlProps = {
  id?: string;
  name?: string;
  "data-field"?: string;
  "aria-invalid"?: true;
  "aria-describedby"?: string;
};

type FieldProps = {
  label: string;
  /** The field path, the same one the server reports errors against. */
  name: string;
  error?: string;
  optional?: boolean;
  /** One control: an input or a Select. */
  children: ReactElement<ControlProps>;
};

export function Field({ label, name, error, optional, children }: FieldProps) {
  const id = `${useId()}${name}`;
  const errorId = `${id}-error`;
  return (
    <div className="field" data-invalid={error ? "" : undefined}>
      <label className="field-label" htmlFor={id}>
        {label}
        {optional && <span className="field-optional">Optional</span>}
      </label>
      {cloneElement(children, {
        id,
        name,
        "data-field": name,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": error ? errorId : undefined,
      })}
      {error && <p className="field-error" id={errorId} role="alert">{error}</p>}
    </div>
  );
}

/** A native select dressed to match the inputs. */
export function Select({ children, value, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="select">
      <select className="control" value={value} data-empty={value === "" || undefined} {...rest}>
        {children}
      </select>
      <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
        <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

type CheckboxProps = {
  label: ReactNode;
  name: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  error?: string;
  required?: boolean;
};

export function Checkbox({ label, name, checked, onChange, error, required }: CheckboxProps) {
  const id = `${useId()}${name}`;
  const errorId = `${id}-error`;
  return (
    <div className="check" data-invalid={error ? "" : undefined}>
      <label className="check-label" htmlFor={id}>
        <input
          type="checkbox"
          className="check-box"
          id={id}
          name={name}
          data-field={name}
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
        />
        <span className="check-text">{label}</span>
        {required && <span className="field-optional">Required</span>}
      </label>
      {error && <p className="field-error" id={errorId} role="alert">{error}</p>}
    </div>
  );
}
