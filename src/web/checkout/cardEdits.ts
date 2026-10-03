import type { CardSurcharge } from "./surchargeState";

/*
  What the things Collect.js reports about the card fields mean. The fields are in iframes, so the page learns of
  an edit only through these reports: a field taking focus, a validation report, a lookup that names the card.
  The decisions are here, apart from the hook that listens, so they can be tested.
*/

/** The card Collect.js last looked up while the number was typed. `surcharge` is there only on an enrolled account. */
export type CardLookup = { surcharge?: CardSurcharge; type?: string; bin?: string; category?: string };

/** What happened to the card fields, as far as the rest of the page cares. "emptied": the number field has nothing in it. */
export type CardEdit = "edited" | "emptied";

export type FieldReport = { ok: boolean; message: string };

/**
  Whether a validation report means the field was edited. Collect.js reports a field when what it holds becomes
  valid or invalid, and again, unchanged, each time the field is left. Clicking the pay button leaves the field
  that had focus, so a repeat arrives right after a click and must not count as the customer changing the card.
*/
export function reportIsEdit(last: FieldReport | undefined, next: FieldReport): boolean {
  return last === undefined || last.ok !== next.ok || last.message !== next.message;
}

/** Six digits of a number and eight digits of the same number are the same card. */
const sameCard = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);

/**
  Whether a lookup names a different card from the one the last lookup named. The first lookup for a number
  names the card that was typed, which is not a change.
*/
export function lookupIsNewCard(lastBin: string | undefined, bin: string | undefined): boolean {
  return Boolean(lastBin && bin && !sameCard(lastBin, bin));
}

/**
  What a validation report says about the number field: it holds a whole number, it holds nothing, or it holds
  something else, which is a number being typed over.
*/
export function numberReport(ok: boolean, message: string): "complete" | "empty" | "edited" {
  if (ok) return "complete";
  return /empty/i.test(message) ? "empty" : "edited";
}

const text = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

/**
  What a lookup from Collect.js tells the page. Only one with a BIN names a card: the BIN is what a surcharge is
  quoted on, and a card without one cannot replace the card in hand. A type alone is enough to draw the brand
  mark and nothing else. A lookup that overtook the save of the number comes back with every field null: nothing.
*/
export function readLookup(found: unknown): { named: CardLookup } | { brand: string } | null {
  if (typeof found !== "object" || found === null) return null;
  const { bin, type, category, surcharge } = found as Record<string, unknown>;
  const named = text(bin);
  if (named !== undefined) return { named: { surcharge: surcharge as CardSurcharge | undefined, type: text(type), bin: named, category: text(category) } };
  const brand = text(type);
  return brand === undefined ? null : { brand };
}
