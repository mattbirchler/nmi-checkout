import { test, expect } from "bun:test";
import { createDb } from "../src/server/db";
import { createLinks } from "../src/server/portalLinks";
import { createSecretBox } from "../src/server/secretBox";
import { parsePortal } from "../src/shared/portal";

function setup() {
  const db = createDb(":memory:");
  let t = Date.parse("2026-10-08T12:00:00Z");
  const links = createLinks(db, createSecretBox("test-secret"), () => t);
  const parsed = parsePortal({ name: "Members" });
  if (!parsed.ok) throw new Error("bad portal");
  db.insertPortal("po_1", parsed.config, "local");
  return { db, links, advance: (ms: number) => { t += ms; } };
}

test("a link opens with its token, and the token is not in the database", () => {
  const { db, links } = setup();
  const made = links.create("po_1", "777");
  expect(made.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(links.open(made.token)).toMatchObject({ id: made.id, portalId: "po_1", subscriptionId: "777", expiresAt: null });
  expect(JSON.stringify(db.listLinks("po_1"))).not.toContain(made.token);
});

test("a wrong token, an expired link and a revoked link all open nothing", () => {
  const { db, links, advance } = setup();
  expect(links.open("nope")).toBeNull();
  expect(links.open("")).toBeNull();

  const short = links.create("po_1", "777", { expiresIn: 60 });
  expect(short.expiresAt).toBe("2026-10-08T12:01:00.000Z");
  expect(links.open(short.token)).not.toBeNull();
  advance(61_000);
  expect(links.open(short.token)).toBeNull();

  const revoked = links.create("po_1", "777");
  expect(db.revokeLink(revoked.id, "2026-10-08T12:05:00.000Z")).toBe(true);
  expect(links.open(revoked.token)).toBeNull();
});

test("a link made for a payment can be found again by that payment", () => {
  const { db, links } = setup();
  const made = links.create("po_1", "777", { paymentId: "pay_1" });
  expect(links.tokenFor("pay_1")).toBe(made.token);
  expect(links.tokenFor("pay_other")).toBeNull();
  // Sealed, so the database alone does not give the token away.
  expect(JSON.stringify(db.listLinks("po_1"))).not.toContain(made.token);
  // A link made through the API keeps no copy at all.
  expect(db.getLink(links.create("po_1", "888").id)!.sealedToken).toBeNull();
});

test("cancelling is remembered on the link", () => {
  const { db, links } = setup();
  const made = links.create("po_1", "777");
  const ended = { at: "2026-10-08T12:00:00.000Z", planName: "Gold", amount: 2900, every: { unit: "month" as const, count: 1 }, paidThrough: "2026-11-07" };
  db.endLink(made.id, ended);
  expect(links.open(made.token)!.ended).toEqual(ended);
});

test("a portal stored before a setting existed is read with that setting's default", () => {
  const { db } = setup();
  db.insertPortal("po_old", { name: "Old" } as any, "local");
  expect(db.getPortal("po_old")!.config.actions.cancel).toBe(true);
  expect(db.listPortals("local").map((p) => p.id).sort()).toEqual(["po_1", "po_old"]);
  expect(db.listPortals("other")).toEqual([]);
});
