import { test, expect } from "bun:test";
import { parsePortal } from "../src/shared/portal";
import { samplePortal } from "../src/web/merchant/portal/samplePortal";

const config = (() => { const p = parsePortal({ name: "Members", plans: ["gold", "silver"] }); if (!p.ok) throw new Error(); return p.config; })();
const gold = { id: "gold", name: "Gold", amount: 2900, every: { unit: "month" as const, count: 1 }, payments: null };
const silver = { ...gold, id: "silver", name: "Silver", amount: 1500 };

test("the preview's subscriber is on the first plan the portal offers, with the rest to switch to", () => {
  const p = samplePortal(config, [silver, gold, { ...gold, id: "staff" }], new Date("2026-10-08T12:00:00Z"));
  if (p.state !== "active") throw new Error("expected active");
  expect(p.subscription.plan.id).toBe("gold");
  expect(p.plans.map((x) => x.id)).toEqual(["gold", "silver"]);
  expect(p.subscription.nextChargeDate).toBe("2026-11-08");
  expect(p.history).toHaveLength(2);
});

test("with no plans chosen, or none loaded yet, the preview still has a subscriber", () => {
  const empty = samplePortal({ ...config, plans: [] }, [], new Date("2026-10-08T12:00:00Z"));
  if (empty.state !== "active") throw new Error("expected active");
  expect(empty.subscription.plan.name).toBe("Monthly membership");
  expect(empty.plans).toEqual([]);
});
