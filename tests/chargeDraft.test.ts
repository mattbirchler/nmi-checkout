import { test, expect } from "bun:test";
import { parseConfig, type Charge } from "../src/shared/config";
import { chargeDrafts } from "../src/web/merchant/chargeDraft";

const TYPES = ["fixed", "items", "custom", "subscription"] as const;
const fixed: Charge = { type: "fixed", amount: 2500, description: "Deposit" };
const items: Charge = {
  type: "items",
  items: [{ name: "Stoneware mug", unitAmount: 2800, quantity: 2 }, { name: "Linen tea towel", unitAmount: 1300, quantity: 1 }],
  tax: 611, shipping: 700,
};
const custom: Charge = { type: "custom", minimum: 500, presets: [1000, 2500], description: "Donation" };
const subscription: Charge = { type: "subscription", amount: 1900, interval: "year", payments: 3, description: "Membership" };

const valid = (charge: Charge) => parseConfig({ name: "x", charge }).ok;

test("the default for every unseen type is a valid charge, whatever the starting point", () => {
  for (const start of [fixed, items, custom, subscription]) {
    for (const type of TYPES) {
      const next = chargeDrafts(start).switchTo(type);
      expect(next.type).toBe(type);
      expect(valid(next)).toBe(true);
    }
  }
});

test("defaults are valid even when the charge being left is half typed", () => {
  const broken: Charge = { type: "fixed", amount: Number.NaN, description: "" };
  for (const type of TYPES) expect(valid(chargeDrafts(broken).switchTo(type))).toBe(type !== "fixed");
  const empty: Charge = { type: "items", items: [{ name: "", unitAmount: 0, quantity: 1 }], tax: 0, shipping: 0 };
  expect(valid(chargeDrafts(empty).switchTo("fixed"))).toBe(true);
  expect(valid(chargeDrafts(empty).switchTo("subscription"))).toBe(true);
});

test("switching away and back restores the original exactly", () => {
  const drafts = chargeDrafts(fixed);
  drafts.switchTo("items");
  expect(drafts.switchTo("fixed")).toEqual(fixed);
  expect(drafts.current()).toEqual(fixed);
});

test("a fixed amount carries to the subscription amount and to one item", () => {
  const drafts = chargeDrafts(fixed);
  expect(drafts.switchTo("subscription")).toEqual({ type: "subscription", amount: 2500, interval: "month", payments: 0, description: "Deposit" });
  expect(chargeDrafts(fixed).switchTo("items")).toEqual({
    type: "items", items: [{ name: "Deposit", unitAmount: 2500, quantity: 1 }], tax: 0, shipping: 0,
  });
});

test("an item with no description to borrow gets a plain name", () => {
  const next = chargeDrafts({ type: "fixed", amount: 4000, description: "" }).switchTo("items");
  expect(next).toMatchObject({ items: [{ name: "Item", unitAmount: 4000, quantity: 1 }] });
});

test("a description carries between fixed, custom and subscription", () => {
  expect(chargeDrafts(fixed).switchTo("custom")).toMatchObject({ type: "custom", description: "Deposit" });
  expect(chargeDrafts(custom).switchTo("fixed")).toMatchObject({ type: "fixed", description: "Donation" });
  expect(chargeDrafts(custom).switchTo("subscription")).toMatchObject({ description: "Donation" });
  expect(chargeDrafts(subscription).switchTo("fixed")).toEqual({ type: "fixed", amount: 1900, description: "Membership" });
});

test("line items carry their total to a single amount", () => {
  expect(chargeDrafts(items).switchTo("fixed")).toEqual({ type: "fixed", amount: 8211, description: "" });
  const one: Charge = { type: "items", items: [{ name: "Print", unitAmount: 4000, quantity: 1 }], tax: 0, shipping: 0 };
  expect(chargeDrafts(one).switchTo("subscription")).toMatchObject({ amount: 4000, description: "Print" });
});

test("remember then switchTo round-trips an edited items list", () => {
  const drafts = chargeDrafts(fixed);
  const first = drafts.switchTo("items");
  if (first.type !== "items") throw new Error("expected items");
  const edited: Charge = { ...first, items: [...first.items, { name: "Gift wrap", unitAmount: 400, quantity: 3 }], shipping: 500 };
  drafts.remember(edited);
  expect(drafts.current()).toEqual(edited);
  drafts.switchTo("fixed");
  expect(drafts.switchTo("items")).toEqual(edited);
});

test("what it hands out is a copy, so later edits to it do not change what is remembered", () => {
  const drafts = chargeDrafts(items);
  const out = drafts.current();
  if (out.type !== "items") throw new Error("expected items");
  out.items.pop();
  expect(drafts.current()).toEqual(items);
});

test("a type edited after the first switch is restored, not rebuilt from the latest amount", () => {
  const drafts = chargeDrafts(fixed);
  drafts.switchTo("subscription");
  drafts.switchTo("fixed");
  drafts.remember({ type: "fixed", amount: 9900, description: "Deposit" });
  expect(drafts.switchTo("subscription")).toMatchObject({ amount: 2500 });
});
