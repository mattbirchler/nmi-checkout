# NMI Checkout

A hosted checkout page for NMI merchants: you build a checkout in the browser (or describe it as JSON), and customers pay it at a link. This is a concept build, one Bun server with a React frontend, that takes real payments on the NMI test gateway.

## Setup

You need [Bun](https://bun.sh). The project was built with Bun 1.4.

```bash
bun install
```

Create a `.env` file in the project root with these six variables. Bun loads it on start. The file is gitignored, so keep it that way.

| Variable | What it is |
|---|---|
| `TEST_API` | Security key for the test gateway account. Stays on the server. |
| `TEST_V4` | v4 API key for the test account. Stays on the server. Not used until surcharging is built. |
| `TEST_PUBLIC` | Collect.js tokenization key for the test account. Sent to the browser. |
| `LIVE_API` | Security key for the live gateway account. Stays on the server. |
| `LIVE_V4` | v4 API key for the live account. Stays on the server. |
| `LIVE_PUBLIC` | Collect.js tokenization key for the live account. Sent to the browser. |

A checkout uses the test keys unless it is switched to Live (`"mode": "live"` in its configuration). All three keys for a mode must be present, or checkouts in that mode show "This checkout isn't able to take payments right now." Without `LIVE_API`, `LIVE_V4` and `LIVE_PUBLIC`, the builder's Live switch says that live payments aren't set up on the account and leaves the checkout in Test.

**The live keys charge real cards.** Never use a live checkout for a test payment. Everything in this README uses test mode, which is the default.

## Run

```bash
bun run dev     # the API and the page on http://localhost:3000
```

Set `PORT` to use another port. The first time a database is used the server adds four sample checkouts (one per template) and logs how many. That happens once per database: samples you delete stay deleted.

The database is `data/checkout.sqlite`. It is created on start and safe to delete. Columns added to an existing table later are added automatically on start.

```bash
bun test            # unit and API tests (the gateway is stubbed)
bun run typecheck
```

## Build a checkout

Open `http://localhost:3000`. The first page lists your checkouts, each with a miniature of its page, what it charges, and whether it is in Test or Live.

1. Choose **New checkout** and pick a template: invoice payment, product order, donation or membership. The builder opens with the editor on the left and the real checkout page on the right.
2. Edit it. There are five sections: what you're charging, what you collect, content, branding, and payment options. The preview changes as you type, and there is no save button: changes save on their own and the top bar says "Saved". If a value can't be saved, the top bar says "Fix the highlighted fields"; click it to go to the field.
3. Click the name in the top bar to rename the checkout. The two icons in the middle of the bar switch the preview between a desktop window and a phone.
4. Choose **Get link**. You get the checkout's address with a button to copy it, a button to open it in a new tab, and a QR code to scan with a phone. On `localhost` a phone can't reach the address in the QR code, so use your computer's network address there instead.
5. Pay it with the test card below. The receipt has its own address, and it keeps working if you later delete the checkout.

The **Test / Live** switch in the top bar decides which gateway account the checkout uses. Switching to Live asks first, and a live checkout is marked "Live: real payments" in the top bar and in the Get link dialog. Leave everything in Test unless you mean to charge a real card.

To delete a checkout, or copy its link without opening it, use the menu on its card in the list.

## API

Everything the builder sets is one API call. Post a configuration to `POST /api/checkouts`, and the response has the checkout's `id` and the `url` to send to a customer. This is a fixed-amount checkout:

```bash
curl -X POST http://localhost:3000/api/checkouts \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Invoice 1042",
    "charge": { "type": "fixed", "amount": 48500, "description": "Invoice 2026-1042" },
    "fields": { "billingAddress": "required" },
    "content": { "headline": "Halvorsen Design Studio" },
    "branding": { "color": "#1B2A4A", "layout": "centered" }
  }'
```

This is a concept API with no authentication. A production integration would also send your API key.

The builder's **Developers** tab writes this request for the checkout you are editing, as curl, JavaScript or Python, and keeps it up to date as you change settings: the lines that changed light up for a moment. It sends only what differs from the defaults, so it stays short. **Run request** posts it and shows the real response, with a link to the checkout it created (named after yours, with "(API)" on the end). If a field in the editor isn't valid, the response is the API's own `422` with the fields to fix.

To offer a returning customer their saved card, pass their Customer Vault ID as `customer.vaultId`. The Developers tab has a field for it, says which card it found, and shows that card in the preview. The vault ID never reaches the checkout page: the customer sees only the card's brand, last four digits and expiry.

Amounts are in cents. The other charge types are `items` (line items with tax and shipping), `custom` (the customer chooses the amount) and `subscription`. There is a working example of each in `src/shared/templates.ts`, which the server uses to seed a first run. The full schema is in `src/shared/config.ts`.

Other endpoints:

- `GET /api/checkouts` lists checkouts, and `GET /api/checkouts/:id` returns one.
- `PATCH /api/checkouts/:id` merges a partial configuration into an existing checkout. Receipts for payments already made do not change.
- `DELETE /api/checkouts/:id` deletes a checkout. Its link stops working, and receipts for payments already made stay.
- `GET /api/templates` returns the four templates as complete configurations.
- `GET /api/checkouts/:id/saved-card` returns `{ "savedCard": { "brand", "last4", "exp" } }` for the checkout's vault ID, or `{ "savedCard": null }`. It is what the builder uses, and it never returns the vault ID.

## Test cards

| | |
|---|---|
| Card number | `4111111111111111` |
| Expiration | any future date, for example `10/29` |
| Security code | `999` |

An amount under $1.00 is declined, which is how to see the decline message.

## What works

- The builder: a list of checkouts, four templates, a visual editor with a live preview of the real page at desktop and phone sizes, automatic saving, and "Get link" with a QR code.
- The Developers panel: the exact API request for the checkout being edited in curl, JavaScript and Python, updated live with the changed lines highlighted, a "Run request" button that shows the real response, and a Customer Vault ID field that puts the customer's saved card in the preview.
- Four charge types: a fixed amount, line items with tax and shipping, an amount the customer chooses (with a minimum and suggested amounts), and a subscription.
- The amount is always worked out on the server from the stored configuration.
- Card fields from Collect.js, styled to match the page. Card numbers never reach this server.
- Three layouts (split, centered, compact), light and dark themes, the merchant's color, font, corners and logo, and a phone layout for each.
- Optional and required fields: email, phone, company, billing and shipping address, custom text, dropdown and checkbox fields, consent checkboxes, text blocks and policy links.
- Saving a card to the Customer Vault, and paying with a saved card.
- Subscriptions through NMI recurring billing: the first payment is charged at checkout and the schedule starts one interval later.
- Declines keep what the customer typed. A payment whose outcome is unknown locks the form so it cannot be charged twice, and a repeated request for the same attempt is never charged again.
- A receipt page that can be printed. It is a snapshot taken at payment time.
- A test mode ribbon, a loading skeleton, and a "This checkout isn't available" page.

## Not yet built

- Surcharging. The configuration has a `surcharge.enabled` flag, but it is rejected on test and subscription checkouts and nothing reads it yet.
- Email receipts, refunds, and changes to the payments table without deleting the database.
