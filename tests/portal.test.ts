import { test, expect } from "bun:test";
import { describeEvery, parsePortal } from "../src/shared/portal";

test("a portal needs only a name: every action is on, no plans, test mode", () => {
  const r = parsePortal({ name: "Members" });
  if (!r.ok) throw new Error("expected ok");
  expect(r.config.mode).toBe("test");
  expect(r.config.actions).toEqual({ switchPlan: true, changeCard: true, cancel: true, history: true });
  expect(r.config.plans).toEqual([]);
  expect(r.config.branding.layout).toBe("split");
  expect(r.config.content.returnUrl).toBeNull();
});

test("a return link must be a web address, and an empty one is none", () => {
  expect(parsePortal({ name: "M", content: { returnUrl: "" } })).toMatchObject({ ok: true, config: { content: { returnUrl: null } } });
  const bad = parsePortal({ name: "M", content: { returnUrl: "javascript:alert(1)" } });
  expect(bad.ok).toBe(false);
});

test("plans are trimmed, and the same plan twice is refused", () => {
  expect(parsePortal({ name: "M", plans: [" gold ", "silver"] })).toMatchObject({ ok: true, config: { plans: ["gold", "silver"] } });
  const twice = parsePortal({ name: "M", plans: ["gold", "gold"] });
  expect(twice.ok ? [] : twice.errors.map((e) => e.field)).toEqual(["plans.1"]);
});

test("a plan's interval reads as a person would say it", () => {
  const plan = { id: "p", name: "P", amount: 1000, payments: null };
  expect(describeEvery({ ...plan, every: { unit: "month", count: 1 } })).toBe("every month");
  expect(describeEvery({ ...plan, every: { unit: "month", count: 3 } })).toBe("every 3 months");
  expect(describeEvery({ ...plan, every: { unit: "month", count: 12 } })).toBe("every year");
  expect(describeEvery({ ...plan, every: { unit: "day", count: 7 } })).toBe("every week");
  expect(describeEvery({ ...plan, every: { unit: "day", count: 30 } })).toBe("every 30 days");
});
