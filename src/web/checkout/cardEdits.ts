import type { CardSurcharge } from "./surchargeState";

/*
  What the payment component reports about the card typed into it. Its fields are in iframes, so the page learns
  of the card only through these reports.
*/

/** The card last looked up from the number typed. `surcharge` is a figure from the lookup itself, which this page never takes: it asks its own server. */
export type CardLookup = { surcharge?: CardSurcharge; type?: string; bin?: string; category?: string };

/** What happened to the card fields, as far as the rest of the page cares. "emptied": there is no card in them any more. */
export type CardEdit = "edited" | "emptied";

/** Six digits of a number and eight digits of the same number are the same card. */
const sameCard = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);

/**
  Whether a lookup names a different card from the one the last lookup named. The first lookup for a number
  names the card that was typed, which is not a change.
*/
export function lookupIsNewCard(lastBin: string | undefined, bin: string | undefined): boolean {
  return Boolean(lastBin && bin && !sameCard(lastBin, bin));
}
