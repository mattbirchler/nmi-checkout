import { useId } from "react";
import type { PublicCheckout } from "../../shared/public";
import { formatMoney, parseAmountInput } from "../../shared/amount";
import type { FormValues } from "./formState";
import { shownError } from "./Field";

type Props = {
  charge: Extract<PublicCheckout["charge"], { type: "custom" }>;
  values: FormValues;
  onChange: (patch: Partial<FormValues>) => void;
  errors: Record<string, string>;
  touched: ReadonlySet<string>;
};

/** "1,000.50" for 100050: what the customer would type, without the dollar sign. */
const amountText = (cents: number) => formatMoney(cents).replace("$", "");
/** Presets drop the cents when there are none: "$25", "$12.50". */
const presetLabel = (cents: number) => formatMoney(cents).replace(/\.00$/, "");

export function AmountInput({ charge, values, onChange, errors, touched }: Props) {
  const id = useId();
  const noteId = `${id}-note`;
  const error = shownError(errors, touched, "customAmount");
  const amount = parseAmountInput(values.amountText);

  return (
    <div className="amount-field" data-invalid={error ? "" : undefined}>
      <label className="field-label" htmlFor={id}>Amount</label>
      <div className="amount-box">
        <span className="amount-prefix" aria-hidden="true">$</span>
        <input
          className="amount-input amount" id={id} name="customAmount" data-field="customAmount"
          type="text" inputMode="decimal" autoComplete="off" placeholder="0.00" maxLength={12} required
          value={values.amountText}
          onChange={(e) => onChange({ amountText: e.target.value })}
          // Tidy a valid entry on the way out: "1000.5" becomes "1,000.50".
          onBlur={() => { if (amount !== null) onChange({ amountText: amountText(amount) }); }}
          aria-invalid={error ? true : undefined}
          aria-describedby={noteId}
        />
      </div>
      {/* The error takes the helper's place, so nothing below moves. */}
      {error
        ? <p className="amount-note field-error" id={noteId} role="alert">{error}</p>
        : <p className="amount-note" id={noteId}>Minimum {formatMoney(charge.minimum)}</p>}

      {charge.presets.length > 0 && (
        <div className="amount-presets" role="group" aria-label="Suggested amounts">
          {charge.presets.map((preset, i) => (
            <button
              key={i} type="button" className="amount-preset amount"
              aria-pressed={amount === preset}
              onClick={() => onChange({ amountText: amountText(preset) })}
            >
              {presetLabel(preset)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
