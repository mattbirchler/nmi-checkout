import { formatMoney, parseAmountInput } from "../../../shared/amount";
import { Field, useNumberText } from "./controls";

/** Cents as the dollars a merchant types: 2500 is "25.00". */
export const centsToInput = (cents: number): string => formatMoney(cents).replace("$", "");

/** What was typed, in cents, or null while it does not read as an amount. "25." and ".5" count, mid-typing. */
export function inputToCents(text: string): number | null {
  const typed = text.trim().replace(/^\$/, "");
  return parseAmountInput(typed.replace(/(\d)\.$/, "$1").replace(/^\./, "0."));
}

type Props = {
  label: string;
  hideLabel?: boolean;
  /** Cents. NaN while the text is not an amount, which the configuration's validation then reports. */
  value: number;
  onChange: (cents: number) => void;
  error?: string;
  hint?: string;
  /** Left empty means zero, for amounts such as tax that a checkout can do without. */
  optional?: boolean;
};

/**
 * A dollar amount, typed freely and tidied on the way out. While the text is not an amount the field is
 * marked and the configuration cannot be saved, so the last valid amount stays in place for customers.
 */
export function MoneyInput({ label, hideLabel, value, onChange, error, hint, optional }: Props) {
  const read = (text: string) => inputToCents(text) ?? (optional && !text.trim() ? 0 : Number.NaN);
  const [text, setText] = useNumberText(value, centsToInput, read);
  const cents = inputToCents(text);
  // The configuration's own message covers an empty field. Text that is there but wrong gets a more exact one.
  const local = cents !== null || !text.trim() ? undefined
    : /^\$?[\d,]+(\.\d{0,2})?$/.test(text.trim()) ? "That amount is too large"
    : "Enter an amount like 25.00";

  return (
    <Field label={label} hideLabel={hideLabel} error={local ?? error} hint={hint}>
      {({ id, describedBy, invalid }) => (
        <span className="ed-affix" data-invalid={invalid ? "" : undefined}>
          <span className="ed-affix-text" aria-hidden="true">$</span>
          <input
            className="ed-input ed-money" type="text" inputMode="decimal" id={id} value={text} autoComplete="off"
            placeholder="0.00" aria-invalid={invalid} aria-describedby={describedBy}
            onChange={(e) => { setText(e.target.value); onChange(read(e.target.value)); }}
            onBlur={() => { if (cents !== null) setText(centsToInput(cents)); }}
          />
        </span>
      )}
    </Field>
  );
}
