import { test, expect } from "bun:test";
import { parseConfig, type CheckoutConfig } from "../src/shared/config";
import { describeAfter } from "../src/web/merchant/editor/AfterSection";
import { settlePortal } from "../src/web/merchant/settlePortal";

const config = (extra: object): CheckoutConfig => {
  const r = parseConfig({ name: "Club", charge: { type: "subscription", amount: 2900, interval: "month" }, manage: { portalId: "po_1" }, ...extra });
  if (!r.ok) throw new Error("bad config");
  return r.config;
};

test("the portal stays while the checkout is still a subscription in the same mode", () => {
  const before = config({});
  const next = structuredClone(before);
  next.name = "Renamed";
  settlePortal(before, next);
  expect(next.manage.portalId).toBe("po_1");
});

test("changing the charge away from a subscription drops the portal, so the checkout can still be saved", () => {
  const before = config({});
  const next = structuredClone(before);
  next.charge = { type: "fixed", amount: 2500, description: "" };
  settlePortal(before, next);
  expect(next.manage.portalId).toBeNull();
  expect(parseConfig(next).ok).toBe(true);
});

test("changing the mode drops the portal, which belongs to the other account", () => {
  const before = config({});
  const next = structuredClone(before);
  next.mode = "live";
  settlePortal(before, next);
  expect(next.manage.portalId).toBeNull();
});

test("the section's summary says when the receipt carries a manage link", () => {
  expect(describeAfter(config({}))).toBe("Shows a receipt page, with a manage link");
  expect(describeAfter(config({ manage: { portalId: null } }))).toBe("Shows a receipt page");
});
