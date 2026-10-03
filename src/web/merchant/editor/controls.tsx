import {
  useId, useLayoutEffect, useRef, useState,
  type CSSProperties, type KeyboardEvent, type ReactNode, type Ref,
} from "react";

const icon = { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", "aria-hidden": true } as const;
const stroke = { stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;

export const CloseIcon = () => <svg {...icon}><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" {...stroke} /></svg>;
export const PlusIcon = () => <svg {...icon}><path d="M8 3.5v9M3.5 8h9" {...stroke} /></svg>;
const SelectIcon = () => <svg {...icon}><path d="M4.75 6.5L8 9.75l3.25-3.25" {...stroke} /></svg>;

/* ---------- Label, control, message ---------- */

type FieldProps = {
  label: string;
  /** Keep the label for screen readers only, where a heading or the row already says what the control is. */
  hideLabel?: boolean;
  /** Why the value cannot be saved. Shown under the control. */
  error?: string;
  /** A line of help under the control, replaced by the error when there is one. */
  hint?: string;
};

type FieldIds = { id: string; describedBy: string | undefined; invalid: true | undefined };

/** A control with its label above and its error or hint below, wired together for screen readers. */
export function Field({ label, hideLabel, error, hint, children }: FieldProps & { children: (ids: FieldIds) => ReactNode }) {
  const id = useId();
  const noteId = `${id}-note`;
  const note = error ?? hint;
  return (
    <div className="ed-field" data-invalid={error ? "" : undefined}>
      <label className={hideLabel ? "visually-hidden" : "ed-label"} htmlFor={id}>{label}</label>
      {children({ id, describedBy: note ? noteId : undefined, invalid: error ? true : undefined })}
      {note ? <p className={error ? "ed-error" : "ed-hint"} id={noteId}>{note}</p> : null}
    </div>
  );
}

type TextFieldProps = FieldProps & {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  maxLength?: number;
  inputRef?: Ref<HTMLInputElement>;
};

export function TextField({ value, onChange, placeholder, maxLength, inputRef, ...field }: TextFieldProps) {
  return (
    <Field {...field}>
      {({ id, describedBy, invalid }) => (
        <input
          className="ed-input" type="text" id={id} ref={inputRef} value={value} placeholder={placeholder} maxLength={maxLength}
          autoComplete="off" aria-invalid={invalid} aria-describedby={describedBy}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

export function TextArea({ value, onChange, placeholder, maxLength, rows = 3, ...field }: Omit<TextFieldProps, "inputRef"> & { rows?: number }) {
  return (
    <Field {...field}>
      {({ id, describedBy, invalid }) => (
        <textarea
          className="ed-input ed-textarea" id={id} rows={rows} value={value} placeholder={placeholder} maxLength={maxLength}
          aria-invalid={invalid} aria-describedby={describedBy}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

export type Option<T extends string> = {
  value: T; label: string;
  /** Shown in place of the label, which is then the tooltip and the name for screen readers. */
  icon?: ReactNode;
  /** A small picture shown before the label. */
  mark?: ReactNode;
};

export function SelectField<T extends string>({ value, onChange, options, ...field }: FieldProps & {
  value: T; onChange: (value: T) => void; options: Option<T>[];
}) {
  return (
    <Field {...field}>
      {({ id, describedBy, invalid }) => (
        <span className="ed-select">
          <select
            className="ed-input" id={id} value={value} aria-invalid={invalid} aria-describedby={describedBy}
            onChange={(e) => onChange(e.target.value as T)}
          >
            {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <SelectIcon />
        </span>
      )}
    </Field>
  );
}

/* ---------- Numbers ---------- */

/**
 * The text of a number being typed. The merchant's own text stays as typed while it means the same as the
 * value in the configuration, and is replaced when the value changes from somewhere else.
 */
export function useNumberText(value: number, format: (value: number) => string, read: (text: string) => number) {
  const show = (v: number) => (Number.isFinite(v) ? format(v) : "");
  const [text, setText] = useState(() => show(value));
  const [seen, setSeen] = useState(value);
  if (!Object.is(seen, value)) {
    setSeen(value);
    if (!Object.is(read(text), value)) setText(show(value));
  }
  return [text, setText] as const;
}

type NumberFieldProps = FieldProps & {
  /** A whole number. NaN while the text is not one, which the configuration's validation then reports. */
  value: number;
  onChange: (value: number) => void;
  /** Text after the number, inside the control: "payments". */
  suffix?: string;
  /** Below this the value is refused here, with this message. For limits the configuration itself does not have. */
  min?: number;
  minMessage?: string;
};

const readWhole = (text: string) => (/^\d{1,6}$/.test(text.trim()) ? Number(text.trim()) : Number.NaN);

/** A whole number, typed freely. */
export function NumberField({ value, onChange, suffix, min, minMessage, error, ...field }: NumberFieldProps) {
  const tooLow = (n: number) => min !== undefined && n < min;
  const read = (text: string) => { const n = readWhole(text); return tooLow(n) ? Number.NaN : n; };
  const [text, setText] = useNumberText(value, String, read);
  const typed = readWhole(text);
  const local = tooLow(typed) ? minMessage : text.trim() && Number.isNaN(typed) ? "Enter a whole number" : undefined;

  return (
    <Field {...field} error={local ?? error}>
      {({ id, describedBy, invalid }) => (
        <span className="ed-affix" data-invalid={invalid ? "" : undefined}>
          <input
            className="ed-input" type="text" inputMode="numeric" id={id} value={text} autoComplete="off"
            aria-invalid={invalid} aria-describedby={describedBy}
            onChange={(e) => { setText(e.target.value); onChange(read(e.target.value)); }}
            onBlur={() => { if (Number.isFinite(typed)) setText(String(typed)); }}
          />
          {suffix ? <span className="ed-affix-text" aria-hidden="true">{suffix}</span> : null}
        </span>
      )}
    </Field>
  );
}

/* ---------- Choices ---------- */

type SegmentedProps<T extends string> = {
  label: string;
  value: T;
  options: Option<T>[];
  onChange: (value: T) => void;
  error?: string;
  /** "bare": the switch alone, named for screen readers. "row": label on the left. "stack": label above, full width. */
  layout?: "bare" | "row" | "stack";
  /** The one value that can be chosen while another setting holds it there. The others are shown and cannot be picked. */
  only?: T;
  /** A line under the switch, in a row or a stack: why it is held, and where to change that. */
  note?: ReactNode;
};

/** A small either-or switch. Radio buttons underneath, so the arrow keys and screen readers treat it as one. */
export function Segmented<T extends string>({ label, value, options, onChange, error, layout = "bare", only, note }: SegmentedProps<T>) {
  const name = useId();
  const style = { "--count": options.length, "--index": options.findIndex((o) => o.value === value) } as CSSProperties;
  // Only what is drawn: the bare switch has no row under it for an error or a note.
  const described = layout === "bare" ? "" : [error ? `${name}-error` : "", note ? `${name}-note` : ""].filter(Boolean).join(" ");
  const group = (
    <div
      className="segmented" role="radiogroup" style={style} data-held={only === undefined ? undefined : ""}
      aria-label={layout === "bare" ? label : undefined} aria-labelledby={layout === "bare" ? undefined : `${name}-label`}
      aria-describedby={described || undefined}
    >
      <span className="segmented-thumb" aria-hidden="true" />
      {options.map((o) => {
        const held = only !== undefined && o.value !== only;
        return (
          <label
            key={o.value} className="segmented-option" title={o.icon ? o.label : undefined}
            data-selected={o.value === value ? "" : undefined} data-held={held ? "" : undefined}
          >
            <input
              type="radio" className="visually-hidden" name={name} value={o.value} disabled={held}
              checked={o.value === value} onChange={() => onChange(o.value)}
            />
            {o.icon ? <>{o.icon}<span className="visually-hidden">{o.label}</span></>
              : o.mark ? <span className="segmented-marked">{o.mark}{o.label}</span> : o.label}
          </label>
        );
      })}
    </div>
  );
  if (layout === "bare") return group;
  return (
    <div className="ed-setting" data-layout={layout}>
      <span className="ed-label" id={`${name}-label`}>{label}</span>
      {group}
      {error ? <p className="ed-error" id={`${name}-error`}>{error}</p> : null}
      {note ? <div className="ed-setting-note" id={`${name}-note`}>{note}</div> : null}
    </div>
  );
}

/** An on-off switch with its label beside it. */
export function Toggle({ label, name, value, onChange, error, hint, disabled }: {
  label: string; value: boolean; onChange: (value: boolean) => void; error?: string; disabled?: boolean;
  /** The switch's name for screen readers, where the label alone does not say which row it belongs to. */
  name?: string;
  /** A line of help under the switch, replaced by the error when there is one. */
  hint?: ReactNode;
}) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div className="ed-toggle-field">
      <label className="ed-toggle">
        <input
          type="checkbox" role="switch" className="visually-hidden" checked={value} disabled={disabled} aria-label={name}
          aria-invalid={error ? true : undefined} aria-describedby={note ? id : undefined}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="ed-toggle-track" aria-hidden="true" />
        <span className="ed-toggle-label">{label}</span>
      </label>
      {note ? <p className={error ? "ed-error" : "ed-hint"} id={id}>{note}</p> : null}
    </div>
  );
}

/** A button that is only an icon. The label is its name for screen readers and its tooltip. */
export function IconButton({ label, onClick, disabled, quiet, children }: {
  label: string; onClick: () => void; disabled?: boolean;
  /** Stays out of sight until its row is hovered or holds the focus. */
  quiet?: boolean;
  children: ReactNode;
}) {
  return (
    <button type="button" className="icon-button" data-quiet={quiet ? "" : undefined} aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

/* ---------- Lists ---------- */

/**
 * Moves the focus after a list changes: to the row that was just added, or to a neighbor of the one removed.
 * Ask for an element by selector, inside the list, and it is focused once the change is on screen.
 */
export function useFocusAfterChange<T extends HTMLElement>() {
  const root = useRef<T>(null);
  const wanted = useRef<{ selector: string; select: boolean } | null>(null);
  useLayoutEffect(() => {
    const want = wanted.current;
    if (!want) return;
    wanted.current = null;
    const el = root.current?.querySelector<HTMLElement>(want.selector);
    if (!el) return;
    el.focus();
    if (want.select && el instanceof HTMLInputElement) el.select();
  });
  return {
    root,
    /** `select` also selects the text, for a row that arrives with a name to type over. */
    focus: (selector: string, select = false) => { wanted.current = { selector, select }; },
  };
}

/** A key for each row of a list that has no ids of its own, so a row keeps its state when another is removed. */
export function useRowKeys(count: number) {
  const next = useRef(0);
  const keys = useRef<number[]>([]);
  while (keys.current.length < count) keys.current.push(next.current++);
  keys.current.length = count;
  return {
    keys: keys.current,
    /** Call when removing the row at this index, before the list changes. */
    remove: (index: number) => { keys.current.splice(index, 1); },
  };
}

type Chip = { text: string; error?: string };

/** Short values in a row, each with a button to remove it. */
export function Chips({ label, chips, removeLabel, onRemove, onEmpty }: {
  label: string;
  chips: Chip[];
  removeLabel: (chip: Chip, index: number) => string;
  onRemove: (index: number) => void;
  /** Called when the last chip is removed, so the focus can go somewhere that still exists. */
  onEmpty?: () => void;
}) {
  const { root, focus } = useFocusAfterChange<HTMLUListElement>();
  if (!chips.length) return null;
  return (
    <ul className="ed-chips" aria-label={label} ref={root}>
      {chips.map((chip, i) => (
        <li key={i} className="ed-chip" data-chip={i} data-invalid={chip.error ? "" : undefined}>
          <span className="ed-chip-text">{chip.text}</span>
          <button
            type="button" className="ed-chip-remove" aria-label={removeLabel(chip, i)} title={removeLabel(chip, i)}
            onClick={() => {
              if (chips.length === 1) onEmpty?.();
              else focus(`[data-chip="${Math.min(i, chips.length - 2)}"] button`);
              onRemove(i);
            }}
          >
            <CloseIcon />
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * A text box with a button that adds what is typed to a list. Enter adds too. `onAdd` returns why the text
 * was refused, or nothing when it was added, and the box is then cleared for the next one.
 */
export function AddInput({ label, button, placeholder, prefix, maxLength, disabled, error, hint, inputRef, onAdd }: FieldProps & {
  button: string;
  placeholder?: string;
  /** Text before the value, inside the box: "$". */
  prefix?: string;
  maxLength?: number;
  disabled?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  onAdd: (text: string) => string | undefined;
}) {
  const [text, setText] = useState("");
  const [refused, setRefused] = useState<string>();
  const own = useRef<HTMLInputElement | null>(null);

  function add() {
    const problem = text.trim() ? onAdd(text.trim()) : "Type something to add first";
    setRefused(problem);
    if (!problem) setText("");
    own.current?.focus();
  }
  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    add();
  }
  const setRefs = (el: HTMLInputElement | null) => {
    own.current = el;
    if (typeof inputRef === "function") inputRef(el);
    else if (inputRef) inputRef.current = el;
  };

  return (
    <Field label={label} hideLabel error={disabled ? undefined : refused ?? error} hint={hint}>
      {({ id, describedBy, invalid }) => (
        <span className="ed-add">
          <span className="ed-affix" data-invalid={invalid ? "" : undefined}>
            {prefix ? <span className="ed-affix-text" aria-hidden="true">{prefix}</span> : null}
            <input
              className="ed-input" type="text" id={id} ref={setRefs} value={text} placeholder={placeholder} maxLength={maxLength}
              autoComplete="off" disabled={disabled} inputMode={prefix === "$" ? "decimal" : undefined}
              aria-invalid={invalid} aria-describedby={describedBy}
              onChange={(e) => { setText(e.target.value); setRefused(undefined); }} onKeyDown={onKeyDown}
              onBlur={() => { if (!text.trim()) setRefused(undefined); }}
            />
          </span>
          <button type="button" className="button button-small ed-add-button" disabled={disabled} onClick={add}>{button}</button>
        </span>
      )}
    </Field>
  );
}
