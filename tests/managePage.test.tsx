import { test, expect } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ManagePage } from "../src/web/manage/ManagePage";
import { parsePortal, type PublicPortal } from "../src/shared/portal";

const base = (() => { const p = parsePortal({ name: "Members", content: { headline: "Northside Climbing" } }); if (!p.ok) throw new Error(); return p.config; })();
const gold = { id: "gold", name: "Gold", amount: 2900, every: { unit: "month" as const, count: 1 }, payments: null };
const active: PublicPortal = {
  name: base.name, mode: base.mode, actions: base.actions, content: base.content, branding: base.branding, state: "active",
  subscription: { id: "777", plan: gold, nextChargeDate: "2026-11-07", completedPayments: 1, card: { brand: "visa", last4: "1111", exp: "1029" }, email: null },
  plans: [gold, { ...gold, id: "silver", name: "Silver", amount: 1500 }],
  history: [{ id: "t1", date: "2026-10-07T12:00:00Z", amount: 2900, status: "paid", receiptUrl: "/c/co_1/success?payment=pay_1" }],
};
const html = (portal: PublicPortal) => renderToStaticMarkup(<ManagePage portal={portal} token="tok" />);

test("an active subscription shows its plan, card, payments and a way to cancel", () => {
  const page = html(active);
  expect(page).toContain("Northside Climbing");
  expect(page).toContain("$29.00 every month");
  expect(page).toContain("Next payment 7 November 2026");
  expect(page).toContain("ending 1111");
  expect(page).toContain("Change plan");
  expect(page).toContain("Update card");
  expect(page).toContain("Cancel subscription");
  expect(page).toContain("/c/co_1/success?payment=pay_1");
  expect(page).not.toContain("—");
});

test("a section is absent when its action is off, and change plan needs somewhere to go", () => {
  const off = html({ ...active, actions: { switchPlan: true, changeCard: false, cancel: false, history: false }, plans: [gold] });
  expect(off).not.toContain("Update card");
  expect(off).not.toContain("Cancel subscription");
  expect(off).not.toContain("Billing history");
  expect(off).not.toContain("Change plan");
});

test("payments that could not be loaded say so, and none yet says that", () => {
  expect(html({ ...active, history: null })).toContain("Your payments could not be loaded right now.");
  expect(html({ ...active, history: [] })).toContain("No payments to show yet");
});

test("a cancelled subscription says when it runs to, and one that ended elsewhere says only that", () => {
  const shell = { name: base.name, mode: base.mode, actions: base.actions, content: base.content, branding: base.branding };
  const cancelled = html({ ...shell, state: "ended", ended: { at: "2026-10-08T12:00:00Z", planName: "Gold", amount: 2900, every: { unit: "month", count: 1 }, paidThrough: "2026-11-07" } });
  expect(cancelled).toContain("Your subscription is cancelled");
  // The apostrophe is escaped in markup, so the sentence is matched from just after it.
  expect(cancelled).toContain("be charged again. Your plan runs until 7 November 2026.");
  expect(cancelled).not.toContain("Update card");
  expect(html({ ...shell, state: "ended", ended: null })).toContain("This subscription has ended.");
});
