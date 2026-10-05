import type { KeyFields, KeySummary } from "../api";

export type KeyValues = { securityKey: string; tokenizationKey: string; v4Key: string };
export const EMPTY_KEYS: KeyValues = { securityKey: "", tokenizationKey: "", v4Key: "" };

/**
  What a form sends: only the fields that hold something, trimmed. An empty field keeps whatever is saved, which
  is how one key is replaced without typing the others again. Pasted keys often arrive with a space or a line
  break around them.
*/
export function fieldsToSend(values: KeyValues): KeyFields {
  const fields: KeyFields = {};
  for (const name of ["securityKey", "tokenizationKey", "v4Key"] as const) {
    const value = values[name].trim();
    if (value) fields[name] = value;
  }
  return fields;
}

/** What is missing before the form can be sent, by field. With keys already saved, nothing is: empty fields keep them. */
export function missingFields(values: KeyValues, saved: KeySummary | null): Partial<Record<keyof KeyValues, string>> {
  if (saved) return {};
  const missing: Partial<Record<keyof KeyValues, string>> = {};
  if (!values.securityKey.trim()) missing.securityKey = "Enter the security key";
  if (!values.tokenizationKey.trim()) missing.tokenizationKey = "Enter the tokenization key";
  return missing;
}

/** A long key cut to its two ends, so a row can show which key it is without running off the card. */
export function shortKey(key: string, keep = 6): string {
  return key.length <= keep * 2 + 3 ? key : `${key.slice(0, keep)}…${key.slice(-keep)}`;
}
