import { test, expect } from "bun:test";
import { createDb } from "../src/server/db";
import { seedOnce } from "../src/server/seed";
import { parsedTemplates } from "../src/shared/templates";
import { parseConfig } from "../src/shared/config";

test("an empty database is seeded with the four templates, named by label", () => {
  const db = createDb(":memory:");
  expect(seedOnce(db)).toBe(4);
  const names = db.listCheckouts().map((c) => c.config.name).sort();
  expect(names).toEqual(parsedTemplates().map((t) => t.label).sort());
});

test("seeding twice adds nothing the second time", () => {
  const db = createDb(":memory:");
  seedOnce(db);
  expect(seedOnce(db)).toBe(0);
  expect(db.listCheckouts()).toHaveLength(4);
});

test("a database that already has a checkout is not seeded", () => {
  const db = createDb(":memory:");
  const r = parseConfig({ name: "Mine", charge: { type: "fixed", amount: 100 } });
  if (!r.ok) throw new Error("bad fixture");
  db.insertCheckout("co_mine", r.config);
  expect(seedOnce(db)).toBe(0);
  expect(db.listCheckouts()).toHaveLength(1);
});

test("samples a merchant deleted do not come back on the next start", () => {
  const db = createDb(":memory:");
  seedOnce(db);
  for (const c of db.listCheckouts()) db.deleteCheckout(c.id);
  expect(seedOnce(db)).toBe(0);
  expect(db.listCheckouts()).toHaveLength(0);
});

test("a database that had checkouts before seeding was recorded is not seeded once it is emptied", () => {
  const db = createDb(":memory:");
  const r = parseConfig({ name: "Mine", charge: { type: "fixed", amount: 100 } });
  if (!r.ok) throw new Error("bad fixture");
  db.insertCheckout("co_mine", r.config);
  seedOnce(db);
  db.deleteCheckout("co_mine");
  expect(seedOnce(db)).toBe(0);
  expect(db.listCheckouts()).toHaveLength(0);
});

test("seeding that fails partway leaves nothing behind, and the next start seeds all four", () => {
  const db = createDb(":memory:");
  let inserts = 0;
  const failing: typeof db = {
    ...db,
    insertCheckout(id, config) {
      if (++inserts === 3) throw new Error("disk full");
      db.insertCheckout(id, config);
    },
  };
  expect(() => seedOnce(failing)).toThrow("disk full");
  expect(db.listCheckouts()).toHaveLength(0);
  expect(db.getMeta("seeded")).toBeNull();

  expect(seedOnce(db)).toBe(4);
  expect(db.listCheckouts()).toHaveLength(4);
  expect(db.getMeta("seeded")).not.toBeNull();
});
