import { useRef, useState, type ReactNode } from "react";
import { formatMoney } from "../../../shared/amount";
import type { Charge } from "../../../shared/config";
import { chargeDrafts, type ChargeDrafts } from "../chargeDraft";
import { rowName } from "../rowNames";
import type { CheckoutEditor } from "../useCheckoutEditor";
import {
  AddInput, Chips, CloseIcon, IconButton, NumberField, PlusIcon, Segmented, TextField,
  useFocusAfterChange, useRowKeys, type Option,
} from "./controls";
import { inputToCents, MoneyInput } from "./MoneyInput";

type ChargeType = Charge["type"];
type ChargeOf<T extends ChargeType> = Extract<Charge, { type: T }>;
/** Changes the charge, when it is of the type the caller is editing. */
type Edit<T extends ChargeType> = (mutate: (charge: ChargeOf<T>) => void) => void;
type EditorProps<T extends ChargeType> = { charge: ChargeOf<T>; edit: Edit<T>; errorFor: CheckoutEditor["errorFor"] };

const icon = { width: 18, height: 18, viewBox: "0 0 18 18", fill: "none", "aria-hidden": true } as const;
const stroke = { stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const TYPES: { type: ChargeType; name: string; about: string; icon: ReactNode }[] = [
  {
    type: "fixed", name: "One-time amount", about: "A set price, paid once",
    icon: <svg {...icon}><circle cx="9" cy="9" r="6.5" {...stroke} /><path d="M10.9 7.1c-.3-.7-1-1.1-1.9-1.1-1.1 0-1.9.6-1.9 1.5 0 2 3.9 1 3.9 3 0 .9-.8 1.5-2 1.5-.9 0-1.7-.4-2-1.1M9 4.9V6m0 6v1.1" {...stroke} strokeWidth={1.3} /></svg>,
  },
  {
    type: "items", name: "Line items", about: "Itemized, with a total",
    icon: <svg {...icon}><path d="M6.5 5h8M6.5 9h8M6.5 13h8" {...stroke} /><path d="M3.25 5h.5M3.25 9h.5M3.25 13h.5" {...stroke} strokeWidth={1.8} /></svg>,
  },
  {
    type: "custom", name: "Customer chooses", about: "They enter what to pay",
    icon: <svg {...icon}><path d="M3 5.5h12M3 12.5h12" {...stroke} /><circle cx="6.5" cy="5.5" r="1.9" fill="var(--m-panel)" {...stroke} /><circle cx="11.5" cy="12.5" r="1.9" fill="var(--m-panel)" {...stroke} /></svg>,
  },
  {
    type: "subscription", name: "Subscription", about: "Repeats on a schedule",
    icon: <svg {...icon}><path d="M14.5 8A5.6 5.6 0 004.3 5.6L3 7.2M3.5 10a5.6 5.6 0 0010.2 2.4L15 10.8" {...stroke} /><path d="M3 4v3.2h3.2M15 14v-3.2h-3.2" {...stroke} /></svg>,
  },
];

/* ---------- One-time amount ---------- */

function FixedEditor({ charge, edit, errorFor }: EditorProps<"fixed">) {
  return (
    <>
      <MoneyInput label="Amount" value={charge.amount} error={errorFor("charge.amount")} onChange={(v) => edit((c) => { c.amount = v; })} />
      <TextField
        label="Description" value={charge.description} maxLength={200} placeholder="Payment"
        hint="What the payment is for. Customers see it next to the amount."
        error={errorFor("charge.description")} onChange={(v) => edit((c) => { c.description = v; })}
      />
    </>
  );
}

/* ---------- Line items ---------- */

const MAX_ITEMS = 50;

function ItemsEditor({ charge, edit, errorFor, savedTotal }: EditorProps<"items"> & { savedTotal: number | null }) {
  const { root, focus } = useFocusAfterChange<HTMLDivElement>();
  const rows = useRowKeys(charge.items.length);
  const full = charge.items.length >= MAX_ITEMS;

  const sum = charge.items.reduce((s, item) => s + item.unitAmount * item.quantity, 0) + charge.tax + charge.shipping;
  // While an amount is half typed the sum is not a number, and the last total that added up is shown instead.
  const total = Number.isFinite(sum) ? sum : savedTotal;
  const listError = errorFor("charge.items");
  const names = charge.items.map((item) => item.name);

  function add() {
    edit((c) => { c.items.push({ name: "New item", unitAmount: 0, quantity: 1 }); });
    // It arrives with a name so the checkout stays valid, selected so that typing replaces it.
    focus(`[data-row="${charge.items.length}"] input`, true);
  }
  function remove(index: number) {
    rows.remove(index);
    edit((c) => { c.items.splice(index, 1); });
    focus(`[data-row="${Math.min(index, charge.items.length - 2)}"] input`);
  }

  return (
    <>
      <div className="ed-list" ref={root} role="group" aria-label="Items">
        <div className="ed-item ed-item-head" aria-hidden="true">
          <span>Item</span><span>Price</span><span>Qty</span><span />
        </div>
        {charge.items.map((item, i) => {
          // Two items with one name are told apart by position, so no two controls share a name.
          const row = rowName(names, i);
          const called = row === item.name.trim() ? row : `item ${row}`;
          return (
            <div className="ed-item" key={rows.keys[i]} data-row={i}>
              <TextField
                label={`Name of item ${i + 1}`} hideLabel value={item.name} maxLength={120} placeholder="Item name"
                error={errorFor(`charge.items.${i}.name`)} onChange={(v) => edit((c) => { c.items[i]!.name = v; })}
              />
              <MoneyInput
                label={`Price of ${called}`} hideLabel optional value={item.unitAmount}
                error={errorFor(`charge.items.${i}.unitAmount`)} onChange={(v) => edit((c) => { c.items[i]!.unitAmount = v; })}
              />
              <NumberField
                label={`Quantity of ${called}`} hideLabel value={item.quantity}
                error={errorFor(`charge.items.${i}.quantity`)} onChange={(v) => edit((c) => { c.items[i]!.quantity = v; })}
              />
              {charge.items.length > 1
                ? <IconButton quiet label={`Remove item ${row}`} onClick={() => remove(i)}><CloseIcon /></IconButton>
                : <span />}
            </div>
          );
        })}
        <div className="ed-list-foot">
          <button type="button" className="ed-add-link" disabled={full} onClick={add}><PlusIcon />Add item</button>
          {full ? <p className="ed-hint">A checkout can have up to {MAX_ITEMS} items.</p> : null}
        </div>
      </div>

      <div className="ed-pair ed-divided">
        <MoneyInput label="Tax" optional value={charge.tax} error={errorFor("charge.tax")} onChange={(v) => edit((c) => { c.tax = v; })} />
        <MoneyInput label="Shipping" optional value={charge.shipping} error={errorFor("charge.shipping")} onChange={(v) => edit((c) => { c.shipping = v; })} />
      </div>

      <div className="ed-total" data-invalid={listError ? "" : undefined}>
        <p className="ed-total-line">
          <span>Total</span>
          <span className="ed-total-amount">{total === null ? "" : formatMoney(total)}</span>
        </p>
        {listError ? <p className="ed-error" role="alert">{listError}</p> : null}
      </div>
    </>
  );
}

/* ---------- Customer chooses ---------- */

const MAX_PRESETS = 6;

function CustomEditor({ charge, edit, errorFor }: EditorProps<"custom">) {
  const addBox = useRef<HTMLInputElement>(null);
  const full = charge.presets.length >= MAX_PRESETS;
  const chips = charge.presets.map((preset, i) => ({ text: formatMoney(preset), error: errorFor(`charge.presets.${i}`) }));
  const presetError = chips.find((chip) => chip.error)?.error ?? errorFor("charge.presets");

  function addPreset(text: string): string | undefined {
    const cents = inputToCents(text);
    if (cents === null) return "Enter an amount like 25.00";
    if (cents < 1) return "Enter an amount greater than zero";
    if (Number.isFinite(charge.minimum) && cents < charge.minimum) return `Presets start at the minimum, ${formatMoney(charge.minimum)}`;
    if (charge.presets.includes(cents)) return `${formatMoney(cents)} is already a preset`;
    edit((c) => { c.presets.push(cents); });
    return undefined;
  }

  return (
    <>
      <MoneyInput
        label="Minimum amount" value={charge.minimum} hint="The least a customer can pay."
        error={errorFor("charge.minimum")} onChange={(v) => edit((c) => { c.minimum = v; })}
      />
      <div className="ed-group" role="group" aria-labelledby="ed-presets-label">
        <span className="ed-label" id="ed-presets-label">Preset amounts</span>
        <Chips
          label="Preset amounts" chips={chips} removeLabel={(chip) => `Remove preset ${chip.text}`}
          onRemove={(i) => edit((c) => { c.presets.splice(i, 1); })} onEmpty={() => addBox.current?.focus()}
        />
        {/* About the presets already there, so it sits with them and not on the box for a new one. */}
        {presetError ? <p className="ed-error" role="alert">{presetError}</p> : null}
        <AddInput
          label="New preset amount" button="Add preset" prefix="$" placeholder="0.00" inputRef={addBox} disabled={full} onAdd={addPreset}
          hint={full ? `A checkout can have up to ${MAX_PRESETS} presets. Remove one to add another.` : `Up to ${MAX_PRESETS} amounts a customer can pick with one click.`}
        />
      </div>
      <TextField
        label="Description" value={charge.description} maxLength={200} placeholder="Payment"
        hint="What the payment is for. Customers see it next to the amount."
        error={errorFor("charge.description")} onChange={(v) => edit((c) => { c.description = v; })}
      />
    </>
  );
}

/* ---------- Subscription ---------- */

type Interval = ChargeOf<"subscription">["interval"];
const INTERVALS: Option<Interval>[] = [
  { value: "week", label: "Weekly" }, { value: "month", label: "Monthly" }, { value: "year", label: "Yearly" },
];
type Ends = "never" | "after";
const ENDS: Option<Ends>[] = [{ value: "never", label: "Never" }, { value: "after", label: "A set number" }];
const DEFAULT_PAYMENTS = 12;

function SubscriptionEditor({ charge, edit, errorFor }: EditorProps<"subscription">) {
  // Zero payments means it never ends, so "a set number" is kept here while the number itself is being typed.
  const [ends, setEnds] = useState<Ends>(charge.payments === 0 ? "never" : "after");
  const lastCount = useRef(charge.payments > 0 ? charge.payments : DEFAULT_PAYMENTS);
  const { root, focus } = useFocusAfterChange<HTMLDivElement>();

  function chooseEnds(next: Ends) {
    setEnds(next);
    if (next === "never") {
      if (charge.payments > 0) lastCount.current = charge.payments;
      edit((c) => { c.payments = 0; });
    } else {
      edit((c) => { c.payments = lastCount.current; });
      focus("input[type=text]", true);
    }
  }

  return (
    <>
      <MoneyInput label="Amount" value={charge.amount} error={errorFor("charge.amount")} onChange={(v) => edit((c) => { c.amount = v; })} />
      <Segmented layout="stack" label="Billed" value={charge.interval} options={INTERVALS} onChange={(v) => edit((c) => { c.interval = v; })} />
      <div className="ed-ends" ref={root}>
        <Segmented layout="stack" label="Ends after" value={ends} options={ENDS} onChange={chooseEnds} />
        {ends === "after" ? (
          <NumberField
            label="Number of payments" hideLabel suffix={charge.payments === 1 ? "payment" : "payments"} value={charge.payments} min={1} minMessage="Enter at least 1 payment"
            error={errorFor("charge.payments")} onChange={(v) => edit((c) => { c.payments = v; })}
          />
        ) : null}
      </div>
      <TextField
        label="Description" value={charge.description} maxLength={200} placeholder="Subscription"
        hint="What the subscription is for. Customers see it next to the amount."
        error={errorFor("charge.description")} onChange={(v) => edit((c) => { c.description = v; })}
      />
    </>
  );
}

/* ---------- The section ---------- */

/** "What you're charging": the kind of charge, then the settings for that kind. */
export function ChargeSection({ editor }: { editor: CheckoutEditor }) {
  const charge = editor.config!.charge;
  const saved = editor.validConfig!.charge;
  const drafts = useRef<ChargeDrafts | null>(null);
  drafts.current ??= chargeDrafts(charge);

  function choose(type: ChargeType) {
    if (type === charge.type) return;
    drafts.current!.remember(charge, saved);
    const next = drafts.current!.switchTo(type);
    editor.update((draft) => { draft.charge = next; });
  }

  function editAs<T extends ChargeType>(type: T): Edit<T> {
    return (mutate) => editor.update((draft) => { if (draft.charge.type === type) mutate(draft.charge as ChargeOf<T>); });
  }
  const { errorFor } = editor;
  const savedTotal = saved.type === "items"
    ? saved.items.reduce((s, item) => s + item.unitAmount * item.quantity, 0) + saved.tax + saved.shipping
    : null;

  return (
    <div className="ed-stack">
      <div className="ed-types" role="radiogroup" aria-label="Type of charge">
        {TYPES.map((t) => (
          <label key={t.type} className="ed-type" data-selected={t.type === charge.type ? "" : undefined}>
            <input type="radio" className="visually-hidden" name="ed-charge-type" checked={t.type === charge.type} onChange={() => choose(t.type)} />
            <span className="ed-type-icon">{t.icon}</span>
            <span className="ed-type-name">{t.name}</span>
            <span className="ed-type-about">{t.about}</span>
          </label>
        ))}
      </div>

      {/* Keyed by type, so each kind starts from the charge it is handed and keeps nothing of the last one's text. */}
      <div className="ed-stack ed-divided" key={charge.type}>
        {charge.type === "fixed" ? <FixedEditor charge={charge} edit={editAs("fixed")} errorFor={errorFor} /> : null}
        {charge.type === "items" ? <ItemsEditor charge={charge} edit={editAs("items")} errorFor={errorFor} savedTotal={savedTotal} /> : null}
        {charge.type === "custom" ? <CustomEditor charge={charge} edit={editAs("custom")} errorFor={errorFor} /> : null}
        {charge.type === "subscription" ? <SubscriptionEditor charge={charge} edit={editAs("subscription")} errorFor={errorFor} /> : null}
      </div>
    </div>
  );
}
