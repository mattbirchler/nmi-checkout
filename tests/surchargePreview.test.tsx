import { test, expect } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseConfig } from "../src/shared/config";
import { toPublicCheckout } from "../src/shared/public";
import { CheckoutPage } from "../src/web/checkout/CheckoutPage";

const DISCLOSURE = "A surcharge of up to 3.00% applies to credit cards. Debit cards are not surcharged.";

function checkout(extra: object, surcharge: { displayPercent: string } | null) {
  const r = parseConfig({ name: "x", charge: { type: "fixed", amount: 2500, description: "Consulting" }, ...extra });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return toPublicCheckout("co_1", r.config, "preview", null, surcharge);
}
const live = { mode: "live", fields: { billingAddress: "required" }, surcharge: { enabled: true } };

test("the preview of a checkout that can surcharge shows the disclosure and no surcharge", () => {
  const html = renderToStaticMarkup(<CheckoutPage checkout={checkout(live, { displayPercent: "3.00" })} preview />);
  expect(html).toContain(DISCLOSURE);
  // The note by the card fields has nothing to say before there is a card: the disclosure is the summary's.
  expect(html).toContain('class="surcharge-notice"');
  expect(html).toContain('data-state="idle"');
  expect(/class="surcharge-notice"[^>]*>(.*?)<\/p>/.exec(html)?.[1]).not.toContain("surcharge of up to");
  // The row's place is there and empty: no amount, and not marked as shown.
  expect(html).toContain('data-slot="surcharge"');
  expect(html).not.toContain('data-slot="surcharge" data-shown');
  expect(html).not.toMatch(/Credit card surcharge \(/);
  expect(html).toContain("Pay $25.00");
  // The card number is described by the note. Collect.js draws nothing in a preview.
  const noteId = /class="surcharge-notice" id="([^"]+)"/.exec(html)?.[1];
  expect(noteId).toBeTruthy();
  expect(html).toContain(`aria-describedby="${noteId}"`);
  expect(html).not.toContain('id="card-number"');
});

test("a checkout that cannot surcharge says nothing about surcharges", () => {
  for (const c of [checkout({}, null), checkout({ mode: "live", fields: { billingAddress: "required" } }, null)]) {
    for (const preview of [true, false]) {
      const html = renderToStaticMarkup(<CheckoutPage checkout={c} preview={preview} />);
      expect(html.toLowerCase()).not.toContain("surcharge");
      expect(html.toLowerCase()).not.toContain("card fee");
    }
  }
});

test("every charge type that can surcharge has one place for the row in each summary it draws", () => {
  const custom = checkout({ ...live, charge: { type: "custom", minimum: 500, presets: [2500] } }, { displayPercent: "3.00" });
  const items = checkout({ ...live, charge: { type: "items", items: [{ name: "Lamp", unitAmount: 4800, quantity: 1 }], tax: 100, shipping: 0 } }, { displayPercent: "3.00" });
  const count = (html: string) => html.split('data-slot="surcharge"').length - 1;
  // Fixed and items: once in the Details list for narrow screens and once in the full summary. Custom: its one total block.
  expect(count(renderToStaticMarkup(<CheckoutPage checkout={checkout(live, { displayPercent: "3.00" })} preview />))).toBe(2);
  expect(count(renderToStaticMarkup(<CheckoutPage checkout={items} preview />))).toBe(2);
  expect(count(renderToStaticMarkup(<CheckoutPage checkout={custom} preview />))).toBe(1);
});
