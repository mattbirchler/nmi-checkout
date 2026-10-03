const MAX_LENGTH = 40;
const FALLBACK = "field";

/**
 * The id a new custom field is stored under, made from its label: "PO number" becomes "po_number".
 * Payment data is keyed by it, so it is made once, when the field is created, and never again.
 * An id already in use gets the next free number on the end.
 */
export function customFieldId(label: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const trim = (id: string) => id.replace(/^_+|_+$/g, "");
  const base = trim(
    label.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_"),
  ) || FALLBACK;

  const first = trim(base.slice(0, MAX_LENGTH));
  if (!used.has(first)) return first;
  for (let n = 2; ; n++) {
    const suffix = `_${n}`;
    const id = trim(base.slice(0, MAX_LENGTH - suffix.length)) + suffix;
    if (!used.has(id)) return id;
  }
}
