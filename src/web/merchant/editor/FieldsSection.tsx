import { useRef, useState } from "react";
import type { CheckoutConfig, FieldMode } from "../../../shared/config";
import { customFieldId } from "../customFieldId";
import { rowName } from "../rowNames";
import { addOption, changeFieldType, seedOptionWaiting } from "../customFieldType";
import type { CheckoutEditor } from "../useCheckoutEditor";
import {
  AddInput, Chips, CloseIcon, IconButton, Segmented, SelectField, TextField, Toggle, useFocusAfterChange, type Option,
} from "./controls";

type Fields = CheckoutConfig["fields"];
type CustomField = Fields["custom"][number];
type StandardField = Exclude<keyof Fields, "custom">;

const MODES: Option<FieldMode>[] = [
  { value: "off", label: "Off" }, { value: "optional", label: "Optional" }, { value: "required", label: "Required" },
];
/** `short` is how a field is named mid-sentence, where it is not simply its label in lower case. */
const STANDARD: { key: StandardField; label: string; short?: string }[] = [
  { key: "email", label: "Email" },
  { key: "phone", label: "Phone" },
  { key: "company", label: "Company" },
  { key: "orderId", label: "Order ID", short: "order ID" },
  { key: "poNumber", label: "PO number", short: "PO number" },
  { key: "billingAddress", label: "Billing address" },
  { key: "shippingAddress", label: "Shipping address" },
];
const TYPES: Option<CustomField["type"]>[] = [
  { value: "text", label: "Text" }, { value: "dropdown", label: "Dropdown" }, { value: "checkbox", label: "Checkbox" },
];
const LockIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
    <rect x="2.25" y="5.25" width="7.5" height="5" rx="1.25" fill="currentColor" />
    <path d="M4 5.25V4a2 2 0 014 0v1.25" stroke="currentColor" strokeWidth="1.25" />
  </svg>
);
const MAX_CUSTOM = 10;
const MAX_OPTIONS = 30;

/** One line for the section's header: "Email, billing address, 2 custom fields". */
export function describeFields(fields: Fields): string {
  const names = STANDARD.filter((f) => fields[f.key] !== "off").map((f) => f.short ?? f.label.toLowerCase());
  const custom = fields.custom.length;
  if (custom) names.push(`${custom} custom field${custom === 1 ? "" : "s"}`);
  if (!names.length) return "Card details only";
  const text = names.join(", ");
  return text[0]!.toUpperCase() + text.slice(1);
}

function OptionsEditor({ field, index, editor, seeded }: {
  field: CustomField; index: number; editor: CheckoutEditor;
  /** The dropdown was given its one option here, and the merchant has not added their own yet. */
  seeded: boolean;
}) {
  const addBox = useRef<HTMLInputElement>(null);
  const path = `fields.custom.${index}.options`;
  const full = field.options.length >= MAX_OPTIONS;
  const edit = (mutate: (options: string[]) => void) => editor.update((draft) => { mutate(draft.fields.custom[index]!.options); });

  function add(text: string): string | undefined {
    if (field.options.some((o) => o.toLowerCase() === text.toLowerCase())) return `"${text}" is already an option`;
    editor.update((draft) => {
      const target = draft.fields.custom[index]!;
      target.options = addOption(target.options, text, seeded);
    });
    return undefined;
  }

  return (
    <div className="ed-group ed-options" role="group" aria-label={`Options for ${field.label.trim() || "this dropdown"}`}>
      <span className="ed-sublabel" aria-hidden="true">Options</span>
      <Chips
        label="Options" chips={field.options.map((text) => ({ text }))} removeLabel={(chip) => `Remove option ${chip.text}`}
        onRemove={(i) => edit((options) => { options.splice(i, 1); })} onEmpty={() => addBox.current?.focus()}
      />
      <AddInput
        label={`New option for ${field.label.trim() || "this dropdown"}`} button="Add option" placeholder="For example, Small" maxLength={80}
        inputRef={addBox} disabled={full} onAdd={add} error={editor.errorFor(path)}
        hint={full ? `A dropdown can have up to ${MAX_OPTIONS} options. Remove one to add another.`
          : seedOptionWaiting(field.options, seeded) ? "Add your own options. The first one replaces Option 1." : undefined}
      />
    </div>
  );
}

/** "What you collect": the standard fields a checkout can ask for, then the merchant's own. */
export function FieldsSection({ editor, onShowSurcharge }: {
  editor: CheckoutEditor;
  /** Takes the merchant to the surcharge switch, which is what holds the billing address at Required. */
  onShowSurcharge: () => void;
}) {
  const { fields, surcharge, receipt } = editor.config!;
  const { root, focus } = useFocusAfterChange<HTMLDivElement>();
  const addBox = useRef<HTMLInputElement>(null);
  // The dropdowns that were given their first option here, by field id.
  const [seeded, setSeeded] = useState<ReadonlySet<string>>(new Set());
  const full = fields.custom.length >= MAX_CUSTOM;

  function changeType(index: number, type: CustomField["type"]) {
    const id = fields.custom[index]!.id;
    let gaveOption = false;
    editor.update((draft) => { gaveOption = changeFieldType(draft.fields.custom[index]!, type); });
    setSeeded((old) => {
      if (old.has(id) === gaveOption) return old;
      const next = new Set(old);
      if (gaveOption) next.add(id); else next.delete(id);
      return next;
    });
  }
  const editField = (index: number, mutate: (field: CustomField) => void) =>
    editor.update((draft) => { mutate(draft.fields.custom[index]!); });

  function add(label: string): string | undefined {
    // The id is made here, once, from the label as first typed. Renaming the field later leaves it alone.
    const id = customFieldId(label, fields.custom.map((f) => f.id));
    editor.update((draft) => { draft.fields.custom.push({ id, label, type: "text", options: [], required: false }); });
    focus(`[data-row="${fields.custom.length}"] input`);
    return undefined;
  }
  function remove(index: number) {
    editor.update((draft) => { draft.fields.custom.splice(index, 1); });
    if (fields.custom.length > 1) focus(`[data-row="${Math.min(index, fields.custom.length - 2)}"] input`);
    else addBox.current?.focus();
  }

  const labels = fields.custom.map((f) => f.label);

  return (
    <div className="ed-stack">
      <div className="ed-modes">
        {STANDARD.map((f) => {
          // A surcharge depends on where the customer is, so the address cannot be made optional while one is on.
          const held = f.key === "billingAddress" && surcharge.enabled;
          // A receipt needs an address to go to, so email stays required while one is being sent.
          const forReceipt = f.key === "email" && receipt.email;
          return (
            <Segmented
              key={f.key} layout="row" label={f.label} value={fields[f.key]} options={MODES}
              error={editor.errorFor(`fields.${f.key}`)} onChange={(mode) => editor.update((draft) => { draft.fields[f.key] = mode; })}
              only={held || forReceipt ? "required" : undefined}
              note={forReceipt ? (
                <><LockIcon />Required while customers are emailed a receipt. That is set under After payment.</>
              ) : held ? (
                <>
                  <LockIcon />Required for surcharging, which depends on the customer's location.{" "}
                  <button type="button" className="ed-note-link" onClick={onShowSurcharge}>Go to the surcharge setting</button>
                </>
              ) : undefined}
            />
          );
        })}
      </div>

      <div className="ed-stack ed-divided" ref={root}>
        <div className="ed-heading">
          <h3 className="ed-heading-title">Custom fields</h3>
          <p className="ed-hint">Anything else you need to ask, such as a size or a gift message.</p>
        </div>

        {fields.custom.length ? (
          <ul className="ed-customs" aria-label="Custom fields">
            {fields.custom.map((field, i) => {
              // Two fields with one label are told apart by position, so no two controls share a name.
              const row = rowName(labels, i);
              const called = row === field.label.trim() ? row : `field ${row}`;
              return (
                // The id never changes once the field exists, so it is the row's key as well.
                <li className="ed-custom" key={field.id} data-row={i}>
                  <div className="ed-custom-main">
                    <TextField
                      label={`Label of custom field ${i + 1}`} hideLabel value={field.label} maxLength={120} placeholder="Label"
                      error={editor.errorFor(`fields.custom.${i}.label`)} onChange={(v) => editField(i, (f) => { f.label = v; })}
                    />
                    <SelectField
                      label={`Type of ${called}`} hideLabel value={field.type} options={TYPES}
                      onChange={(v) => changeType(i, v)}
                    />
                    <IconButton quiet label={`Remove field ${row}`} onClick={() => remove(i)}><CloseIcon /></IconButton>
                  </div>
                  {field.type === "dropdown" ? <OptionsEditor field={field} index={i} editor={editor} seeded={seeded.has(field.id)} /> : null}
                  <Toggle
                    label={field.type === "checkbox" ? "Must be checked to pay" : "Required"}
                    name={`${field.type === "checkbox" ? "Must be checked to pay" : "Required"}, ${called}`}
                    value={field.required} onChange={(v) => editField(i, (f) => { f.required = v; })}
                  />
                </li>
              );
            })}
          </ul>
        ) : null}

        <AddInput
          label="Label for a new custom field" button="Add field" placeholder="Label, for example Gift message" maxLength={120}
          inputRef={addBox} disabled={full} onAdd={add} error={editor.errorFor("fields.custom")}
          hint={full ? `A checkout can have up to ${MAX_CUSTOM} custom fields. Remove one to add another.` : undefined}
        />
      </div>
    </div>
  );
}
