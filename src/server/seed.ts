import { parsedTemplates } from "../shared/templates";
import { newId, type Db } from "./db";

const SEEDED = "seeded";

/**
 * On a database's first run, adds one sample checkout per template. It happens once per database: samples a
 * merchant has deleted stay deleted, however empty the list is on a later start. Returns how many it added.
 */
export function seedOnce(db: Db): number {
  if (db.getMeta(SEEDED)) return 0;
  db.setMeta(SEEDED, new Date().toISOString());
  // A database from before this was recorded, already in use: it has had its first run.
  if (db.listCheckouts().length > 0) return 0;
  const templates = parsedTemplates();
  for (const t of templates) db.insertCheckout(newId("co"), t.config);
  return templates.length;
}
