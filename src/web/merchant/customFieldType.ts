import type { CheckoutConfig } from "../../shared/config";

type CustomField = CheckoutConfig["fields"]["custom"][number];

/** The option a new dropdown starts with. A dropdown with none cannot be saved, and that would hold up every other change. */
export const SEED_OPTION = "Option 1";

/** Changes a custom field's type in place. Returns true when it had to give a new dropdown its first option. */
export function changeFieldType(field: CustomField, type: CustomField["type"]): boolean {
  field.type = type;
  if (type !== "dropdown" || field.options.length > 0) return false;
  field.options = [SEED_OPTION];
  return true;
}

/**
 * True while a dropdown's only option is the one it was given here: the merchant has not added their own yet.
 * `seeded` says the option was given, not typed, so a merchant's own "Option 1" does not count.
 */
export function seedOptionWaiting(options: readonly string[], seeded: boolean): boolean {
  return seeded && options.length === 1 && options[0] === SEED_OPTION;
}

/**
 * The options with one more. While the list is still only the option a new dropdown was given, the first one
 * the merchant adds takes its place, as typing over a selected placeholder would.
 */
export function addOption(options: string[], text: string, seeded: boolean): string[] {
  return seedOptionWaiting(options, seeded) ? [text] : [...options, text];
}
