import { useRef, useState, type FocusEvent } from "react";
import { isWebUrl, type CheckoutConfig } from "../../../shared/config";
import { customFieldId } from "../customFieldId";
import { completeLinkUrl } from "../linkUrl";
import type { CheckoutEditor } from "../useCheckoutEditor";
import {
  AddInput, CloseIcon, IconButton, PlusIcon, TextArea, TextField, Toggle, useFocusAfterChange, useRowKeys,
} from "./controls";

type Content = CheckoutConfig["content"];
type Link = Content["links"][number];

const MAX_BLOCKS = 6;
const MAX_CONSENTS = 4;
const MAX_LINKS = 4;

/** One line for the section's header. */
export const describeContent = (content: Content): string => content.headline.trim() || "No headline";

/** How many characters are left, said only once the limit is close enough to matter. */
function remaining(value: string, max: number): string | undefined {
  const left = max - value.length;
  if (left > Math.max(10, max * 0.1)) return undefined;
  return left === 1 ? "1 character left" : `${left} characters left`;
}

/* ---------- Text blocks ---------- */

/**
 * A block exists in the checkout once it has some text. "Add text block" opens an empty box that is only
 * here, in the editor, until something is typed into it, so adding one never leaves the checkout invalid.
 */
function Blocks({ editor }: { editor: CheckoutEditor }) {
  const { blocks } = editor.config!.content;
  const { root, focus } = useFocusAfterChange<HTMLDivElement>();
  // The id the next block will be saved under. The box keeps it as its key, and so its focus, once it is saved.
  const [pending, setPending] = useState<string | null>(null);
  const waiting = pending !== null;
  const rows = waiting ? [...blocks, { id: pending, text: "" }] : blocks;
  const full = rows.length >= MAX_BLOCKS;

  function add() {
    setPending(customFieldId("block", blocks.map((b) => b.id)));
    focus(`[data-row="${blocks.length}"] textarea`);
  }
  function change(index: number, id: string, text: string) {
    if (index < blocks.length) {
      editor.update((draft) => { draft.content.blocks[index]!.text = text; });
    } else if (text.trim()) {
      setPending(null);
      editor.update((draft) => { draft.content.blocks.push({ id, text }); });
    }
  }
  function remove(index: number) {
    if (index >= blocks.length) setPending(null);
    else editor.update((draft) => { draft.content.blocks.splice(index, 1); });
    if (rows.length > 1) focus(`[data-row="${Math.min(index, rows.length - 2)}"] textarea`);
    else focus(".ed-add-link");
  }

  return (
    <div className="ed-stack ed-divided" ref={root}>
      <div className="ed-heading">
        <h3 className="ed-heading-title">Text blocks</h3>
        <p className="ed-hint">Extra details above the payment form, such as what is included or when it ships.</p>
      </div>

      {rows.length ? (
        <ul className="ed-rows" aria-label="Text blocks">
          {rows.map((block, i) => (
            <li className="ed-row" key={block.id} data-row={i}>
              <TextArea
                label={`Text block ${i + 1}`} hideLabel value={block.text} maxLength={2000} rows={3}
                placeholder="Write something for your customers"
                error={editor.errorFor(`content.blocks.${i}.text`)} hint={remaining(block.text, 2000)}
                onChange={(text) => change(i, block.id, text)}
              />
              <IconButton quiet label={`Remove text block ${i + 1}`} onClick={() => remove(i)}><CloseIcon /></IconButton>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="ed-list-foot">
        <button type="button" className="ed-add-link" disabled={full || waiting} onClick={add}><PlusIcon />Add text block</button>
        {full ? <p className="ed-hint">A checkout can have up to {MAX_BLOCKS} text blocks.</p> : null}
      </div>
    </div>
  );
}

/* ---------- Consent checkboxes ---------- */

function Consents({ editor }: { editor: CheckoutEditor }) {
  const { consents } = editor.config!.content;
  const { root, focus } = useFocusAfterChange<HTMLDivElement>();
  const addBox = useRef<HTMLInputElement>(null);
  const full = consents.length >= MAX_CONSENTS;

  function add(label: string): string | undefined {
    // Made once, from the label as first typed, like a custom field's: payments record which boxes were checked by id.
    const id = customFieldId(label, consents.map((c) => c.id));
    editor.update((draft) => { draft.content.consents.push({ id, label, required: true }); });
    return undefined;
  }
  function remove(index: number) {
    editor.update((draft) => { draft.content.consents.splice(index, 1); });
    if (consents.length > 1) focus(`[data-row="${Math.min(index, consents.length - 2)}"] textarea`);
    else addBox.current?.focus();
  }

  return (
    <div className="ed-stack ed-divided" ref={root}>
      <div className="ed-heading">
        <h3 className="ed-heading-title">Checkboxes</h3>
        <p className="ed-hint">Things a customer agrees to before paying, such as your terms.</p>
      </div>

      {consents.length ? (
        <ul className="ed-customs" aria-label="Checkboxes">
          {consents.map((consent, i) => (
            <li className="ed-custom" key={consent.id} data-row={i}>
              <div className="ed-row">
                <TextArea
                  label={`Label of checkbox ${i + 1}`} hideLabel value={consent.label} maxLength={300} rows={2}
                  placeholder="I agree to the terms"
                  error={editor.errorFor(`content.consents.${i}.label`)} hint={remaining(consent.label, 300)}
                  onChange={(label) => editor.update((draft) => { draft.content.consents[i]!.label = label; })}
                />
                <IconButton quiet label={`Remove checkbox ${i + 1}`} onClick={() => remove(i)}><CloseIcon /></IconButton>
              </div>
              <Toggle
                label="Must be checked to pay" value={consent.required}
                onChange={(required) => editor.update((draft) => { draft.content.consents[i]!.required = required; })}
              />
            </li>
          ))}
        </ul>
      ) : null}

      <AddInput
        label="Label for a new checkbox" button="Add checkbox" placeholder="For example, I agree to the terms" maxLength={300}
        inputRef={addBox} disabled={full} onAdd={add} error={editor.errorFor("content.consents")}
        hint={full ? `A checkout can have up to ${MAX_CONSENTS} checkboxes. Remove one to add another.` : undefined}
      />
    </div>
  );
}

/* ---------- Policy links ---------- */

const EMPTY_LINK: Link = { label: "", url: "" };

/** What a half-filled link still needs. Nothing is said about a row that has not been started. */
function pendingHint(link: Link): string | undefined {
  if (link.label.trim() && !link.url.trim()) return "Add the address to show this link on the checkout.";
  if (link.url.trim() && !link.label.trim()) return "Add a label to show this link on the checkout.";
  return undefined;
}

/**
 * A link is saved once it has both a label and an address. Until then the row is only here, in the editor,
 * so a half-filled link never blocks the rest of the checkout from saving.
 */
function Links({ editor }: { editor: CheckoutEditor }) {
  const { links } = editor.config!.content;
  const { root, focus } = useFocusAfterChange<HTMLDivElement>();
  const [pending, setPending] = useState<Link | null>(null);
  const rows = pending ? [...links, pending] : links;
  // The pending row keeps its key when it is saved, so the box being typed in is never replaced under the cursor.
  const keys = useRowKeys(rows.length);
  const full = rows.length >= MAX_LINKS;

  function add() {
    setPending(EMPTY_LINK);
    focus(`[data-row="${links.length}"] input`);
  }
  const save = (link: Link) => {
    setPending(null);
    editor.update((draft) => { draft.content.links.push(link); });
  };
  function change(index: number, mutate: (link: Link) => void) {
    if (index < links.length) {
      editor.update((draft) => { mutate(draft.content.links[index]!); });
      return;
    }
    const next = { ...pending! };
    mutate(next);
    // Saved as soon as it is a whole link. An address that is still being typed waits until the box is left.
    if (next.label.trim() && isWebUrl(next.url.trim())) save(next);
    else setPending(next);
  }
  /** Leaving the address, or the row: "example.com/terms" is completed, and a new link with both parts is saved. */
  function leave(index: number, e: FocusEvent<HTMLLIElement>) {
    const link = rows[index]!;
    const leftAddress = (e.target as Element) === e.currentTarget.querySelectorAll("input")[1];
    const leftRow = !e.currentTarget.contains(e.relatedTarget);
    if (!leftAddress && (index < links.length || !leftRow)) return;
    const url = completeLinkUrl(link.url);
    if (index < links.length) {
      if (url !== link.url) change(index, (l) => { l.url = url; });
    } else if (link.label.trim() && url) {
      // Whatever the address is. If it is not one, it is marked, and the message says what it needs.
      save({ label: link.label, url });
    } else if (url !== link.url) {
      setPending({ ...link, url });
    }
  }
  function remove(index: number) {
    keys.remove(index);
    if (index >= links.length) setPending(null);
    else editor.update((draft) => { draft.content.links.splice(index, 1); });
    if (rows.length > 1) focus(`[data-row="${Math.min(index, rows.length - 2)}"] input`);
    else focus(".ed-add-link");
  }

  return (
    <div className="ed-stack ed-divided" ref={root}>
      <div className="ed-heading">
        <h3 className="ed-heading-title">Policy links</h3>
        <p className="ed-hint">Shown at the bottom of the checkout, such as your terms or refund policy.</p>
      </div>

      {rows.length ? (
        <ul className="ed-rows" aria-label="Policy links">
          {rows.map((link, i) => {
            const saved = i < links.length;
            const called = link.label.trim() || `link ${i + 1}`;
            return (
              <li className="ed-row ed-link-row" key={keys.keys[i]} data-row={i} onBlur={(e) => leave(i, e)}>
                <TextField
                  label={`Label of link ${i + 1}`} hideLabel value={link.label} maxLength={60} placeholder="Label, for example Terms"
                  error={saved ? editor.errorFor(`content.links.${i}.label`) : undefined}
                  onChange={(label) => change(i, (l) => { l.label = label; })}
                />
                <TextField
                  label={`Address of ${called}`} hideLabel value={link.url} maxLength={500} placeholder="https://"
                  error={saved ? editor.errorFor(`content.links.${i}.url`) : undefined}
                  hint={saved ? undefined : pendingHint(link)}
                  onChange={(url) => change(i, (l) => { l.url = url; })}
                />
                <IconButton quiet label={`Remove ${called}`} onClick={() => remove(i)}><CloseIcon /></IconButton>
              </li>
            );
          })}
        </ul>
      ) : null}

      <div className="ed-list-foot">
        <button type="button" className="ed-add-link" disabled={full || pending !== null} onClick={add}><PlusIcon />Add link</button>
        {full ? <p className="ed-hint">A checkout can have up to {MAX_LINKS} links.</p> : null}
      </div>
    </div>
  );
}

/* ---------- The section ---------- */

/** "Content": the words on the checkout that are the merchant's own. */
export function ContentSection({ editor }: { editor: CheckoutEditor }) {
  const { content } = editor.config!;
  const { errorFor } = editor;
  const set = (mutate: (content: Content) => void) => editor.update((draft) => { mutate(draft.content); });

  return (
    <div className="ed-stack">
      <TextField
        label="Headline" value={content.headline} maxLength={120} placeholder="For example, your business name"
        error={errorFor("content.headline")} hint={remaining(content.headline, 120)}
        onChange={(v) => set((c) => { c.headline = v; })}
      />
      <TextArea
        label="Description" value={content.description} maxLength={1000} rows={3} placeholder="A sentence or two under the headline"
        error={errorFor("content.description")} hint={remaining(content.description, 1000)}
        onChange={(v) => set((c) => { c.description = v; })}
      />

      <Blocks editor={editor} />
      <Consents editor={editor} />
      <Links editor={editor} />

      <div className="ed-stack ed-divided">
        <TextArea
          label="Thank-you message" value={content.thankYou} maxLength={500} rows={2}
          error={errorFor("content.thankYou")}
          hint={remaining(content.thankYou, 500) ?? "Shown on the receipt after a successful payment."}
          onChange={(v) => set((c) => { c.thankYou = v; })}
        />
      </div>
    </div>
  );
}
