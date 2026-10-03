import { parsedTemplates } from "../shared/templates";
import { newId, type Db } from "./db";

const SEEDED = "seeded";

/**
 * On a database's first run, adds one sample checkout per template. It happens once per database: samples a
 * merchant has deleted stay deleted, however empty the list is on a later start. Returns how many it added.
 */
export function seedOnce(db: Db): number {
  if (db.getMeta(SEEDED)) return 0;
  // All or nothing: a failure partway leaves the database unmarked and empty, so the next start tries again.
  return db.transaction(() => {
    // A database from before this was recorded, already in use, has had its first run.
    const templates = db.listCheckouts().length > 0 ? [] : parsedTemplates();
    for (const t of templates) db.insertCheckout(newId("co"), t.config);
    db.setMeta(SEEDED, new Date().toISOString());
    return templates.length;
  });
}
