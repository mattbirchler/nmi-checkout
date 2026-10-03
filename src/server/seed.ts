import { parseConfig } from "../shared/config";
import { TEMPLATES } from "../shared/templates";
import { newId, type Db } from "./db";

/** On a first run, adds one sample checkout per template. Returns how many it added. */
export function seedIfEmpty(db: Db): number {
  if (db.listCheckouts().length > 0) return 0;
  for (const t of TEMPLATES) {
    const parsed = parseConfig({ ...(t.config as object), name: t.label });
    if (!parsed.ok) throw new Error(`Template ${t.key} is invalid: ${JSON.stringify(parsed.errors)}`);
    db.insertCheckout(newId("co"), parsed.config);
  }
  return TEMPLATES.length;
}
