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
  // Said once per summary it is drawn in, and never by the card fields: the summary is the one place for it.
  expect(html).not.toContain("surcharge-notice");
  // Three places draw it, one per form of the summary (the Details list, the full summary, under the total bar),
  // and only one of them is on screen at a time. Each has an unseen copy that holds its height.
  const sizers = /<span class="summary-(surcharge|bar-note)-sizer" aria-hidden="true">[^<]*<\/span>/g;
  expect(html.match(sizers)?.length).toBe(3);
  expect(html.replace(sizers, "").split(DISCLOSURE).length - 1).toBe(3);
  // The row's place is there and empty: no amount, and not marked as shown.
  expect(html).toContain('data-slot="surcharge"');
  expect(html).not.toContain('data-slot="surcharge" data-shown');
  expect(html).not.toMatch(/Credit card surcharge \(/);
  expect(html).toContain("Pay $25.00");
  // The payment component draws nothing in a preview.
  expect(html).not.toContain('id="card-number"');
  // The term stays paired with the sentence for assistive technology while the row is empty.
  expect(html).toMatch(/<dt><span class="summary-surcharge-label" aria-hidden="true">Credit card surcharge<\/span><span class="visually-hidden">Credit card surcharge<\/span><\/dt>/);
  expect(html).not.toMatch(/\bfee\b/i);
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

test("a checkout that can surcharge keeps one line above the pay button for the surcharge, empty until there is one", () => {
  const html = renderToStaticMarkup(<CheckoutPage checkout={checkout(live, { displayPercent: "3.00" })} preview />);
  // The place is there, sized by an unseen copy of its widest sentence, and says nothing yet.
  expect(html).toContain('<p class="pay-surcharge" data-slot="pay-surcharge"><span class="pay-surcharge-sizer" aria-hidden="true">Includes a 0.00% credit card surcharge of $25.00.</span></p>');
  // It comes straight before the pay button.
  expect(html.indexOf('data-slot="pay-surcharge"')).toBeLessThan(html.indexOf('class="pay-button"'));
  expect(html.slice(html.indexOf("</p>", html.indexOf('data-slot="pay-surcharge"')) + 4)).toStartWith("<button");
  // A checkout that cannot surcharge has no such line.
  expect(renderToStaticMarkup(<CheckoutPage checkout={checkout({}, null)} preview />)).not.toContain("pay-surcharge");
});

test("the notice above the pay button is not a live region: focus is what announces it", () => {
  const html = renderToStaticMarkup(<CheckoutPage checkout={checkout({}, null)} />);
  const pay = html.slice(html.indexOf('data-slot="pay"'));
  expect(pay).not.toContain('role="alert"');
  // The one live region there is the polite one that says a settled surcharge.
  expect(pay.split("aria-live").length - 1).toBe(1);
});
