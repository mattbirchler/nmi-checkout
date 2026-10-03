import { test, expect } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseConfig } from "../src/shared/config";
import { toPublicCheckout } from "../src/shared/public";
import { CheckoutPage } from "../src/web/checkout/CheckoutPage";

function page(payments: number, layout = "split") {
  const r = parseConfig({ name: "x", charge: { type: "subscription", amount: 2900, interval: "month", payments, description: "Membership" }, branding: { layout } });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return renderToStaticMarkup(<CheckoutPage checkout={toPublicCheckout("co_1", r.config, "preview", null)} preview />);
}

test("a subscription with one payment is shown as a single payment", () => {
  const html = page(1);
  expect(html).toContain(">Pay $29.00</span>");
  expect(html).not.toContain("Subscribe");
  expect(html).not.toContain("per month");
  expect(html).not.toContain("every month");
  expect(html).not.toContain("1 payments");
  expect(html).toContain("1 payment in total");
  // The compact layout's one line does not promise a schedule either.
  expect(page(1, "compact")).not.toContain("per month");
});

test("a subscription with more payments, or none set, keeps its schedule wording", () => {
  const twelve = page(12);
  expect(twelve).toContain(">Subscribe for $29.00 per month</span>");
  expect(twelve).toContain("Then $29.00 every month for 12 payments in total");
  const open = page(0);
  expect(open).toContain(">Subscribe for $29.00 per month</span>");
  expect(open).toContain("Then $29.00 every month");
  expect(open).not.toContain("in total");
});
