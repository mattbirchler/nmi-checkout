# NMI Checkout concept: design

Date: 2026-10-03
Status: awaiting review

## Purpose

A working concept of a premium hosted checkout that could replace CollectCheckout and stand next to Stripe Checkout and Payment Links. The audience is NMI leadership. The concept has to win buy-in in a live demo, so visual polish and a smooth walkthrough come first and the internals stay simple.

The pitch has one argument: a single product serves both audiences. Developers create a checkout with one API call. Non-developers build the same thing in a web interface. Both produce a link to the same customer-facing page.

## Success criteria

- `bun run dev` starts everything in one process.
- A merchant can build a checkout in the builder, get a link, open it and pay.
- The same checkout can be created with one API request, shown live in the builder.
- Payments really run on the test gateway and the live gateway using keys in `.env`.
- On a live checkout with surcharging on, a credit card shows the correct surcharge for that card and a debit card shows none.
- The checkout page looks and feels like a premium product on desktop and phone.

## Out of scope

- Deployment, hosting, merchant logins and multiple merchant accounts. The `.env` keys stand in for "the merchant".
- Apple Pay, Google Pay and ACH.
- Email and one-time-code lookup of saved cards.
- Drag-and-drop reordering, custom CSS, version history, translations and webhooks.
- Surcharging on subscriptions and on the test gateway.
- Tax on the surcharge itself.

## Stack

- One Bun server (Bun 1.4) serving a React frontend and JSON API routes.
- SQLite through `bun:sqlite` for checkout configurations and a local record of payments.
- Collect.js inline fields for card entry.
- NMI Payment API (`https://secure.nmi.com/api/transact.php`) for sales, recurring billing and the Customer Vault.
- NMI v4 API (`https://secure.nmi.com/api/v4`) for surcharge configuration and eligibility.

Both the test and live keys belong to `secure.nmi.com`. The test keys return "User not found" on `sandbox.nmi.com`.

### Environment variables

| Variable | Use |
|---|---|
| `TEST_API`, `LIVE_API` | Private security key for the Payment API. Server only. |
| `TEST_V4`, `LIVE_V4` | v4 API key, sent as the `Authorization` header. Server only. |
| `TEST_PUBLIC`, `LIVE_PUBLIC` | Public tokenization key for Collect.js. Sent to the browser. |

Each checkout has a mode, test or live, which selects the key set. Secret keys never reach the browser.

## Screens

| Route | Viewer | Purpose |
|---|---|---|
| `/` | Merchant | List of saved checkouts and a "new checkout" button with four templates |
| `/builder/:id` | Merchant | Editor, live preview and Developers panel |
| `/c/:id` | Customer | Checkout page |
| `/c/:id/success` | Customer | Receipt and thank-you message |

## API

| Endpoint | Purpose |
|---|---|
| `POST /api/checkouts` | Create a checkout from a configuration. Returns the id and link. Used by both the builder and the Developers panel. |
| `GET /api/checkouts` | List checkouts |
| `GET /api/checkouts/:id` | Read a configuration |
| `PATCH /api/checkouts/:id` | Update a configuration |
| `GET /api/checkouts/:id/public` | The parts of a configuration the checkout page needs, plus the public tokenization key and, when relevant, saved card and surcharge disclosure details. No secrets. |
| `POST /api/checkouts/:id/pay` | Take a Collect.js token or saved-card choice plus form values and charge through the gateway |
| `GET /api/account/surcharge?mode=live` | Account surcharge configuration for the builder |
| `POST /api/checkouts/:id/surcharge-quote` | Surcharge quote for a saved card |

## Checkout configuration

One JSON document per checkout, validated on every write with a shared schema used by the server, the builder and the checkout page.

- `name`: label shown in the checkout list.
- `mode`: `test` or `live`.
- `charge`: one of
  - `fixed`: amount and description.
  - `items`: list of name, unit price and quantity, plus tax and shipping amounts.
  - `custom`: customer-chosen amount with optional minimum and preset amounts.
  - `subscription`: amount, interval (week, month, year), optional number of payments.
- `fields`: `off`, `optional` or `required` for email, phone, billing address, shipping address and company, plus a list of custom fields. A custom field has a label, a type (text, dropdown with options, checkbox) and a required flag. Custom fields are sent to the gateway as merchant-defined fields.
- `content`: headline, description, text blocks, consent checkboxes (label, required), policy links, thank-you message.
- `branding`: logo, brand color, font (from a curated list), corner style, light or dark, layout (`split`, `centered`, `compact`).
- `customer`: optional Customer Vault ID and an "offer to save card" flag.
- `surcharge`: enabled flag.

Currency is USD throughout.

### Rules

- The server recomputes the amount from the stored configuration and ignores any total sent by the browser. The one exception is the customer-chosen amount, which is validated against the configured minimum.
- Card data goes from the Collect.js fields to the gateway. The server only handles the token.
- Surcharge cannot be enabled when `mode` is `test` or `charge` is `subscription`.
- Enabling surcharge forces billing state and ZIP to required.

## Checkout page

### Layouts

1. Split: summary on a brand-tinted panel on the left, form on the right. Default.
2. Centered: one column card with the summary on top.
3. Compact: slim form with the amount in the pay button.

All three become a single column on phones with the summary folded into an expandable total bar.

### Structure

1. Logo, headline, description.
2. Summary, by charge type: one line and total; items with subtotal, tax, shipping and total; a large amount input with presets; or price per interval with "then $X every month" wording.
3. Contact and address fields, then custom fields.
4. Payment: a saved card preselected with a "use a different card" option, or card number, expiry and CVV with a brand icon and an optional "save this card" checkbox.
5. Text blocks and consent checkboxes.
6. Pay button showing the exact total, policy links and a "Powered by NMI" mark.

### Behavior

- Inline validation as the customer leaves a field, with plain-language messages.
- Browser autofill works on contact and address fields.
- Pay button states: ready, processing (form locked to prevent double charges), success animation, then the receipt.
- Declines show a specific message above the button and keep everything typed.
- Summary lines and totals animate when they change.
- Test checkouts show a "Test mode" ribbon.
- Keyboard navigation, screen reader labels and visible focus states.
- Collect.js fields are styled through Collect.js options to match the page's font, colors and corners. The page's own input style is designed around what Collect.js can match.

### Receipt

Amount paid (surcharge broken out when one applied), card used, transaction ID, date and the thank-you message. Subscriptions also show the next billing date.

### Payment handling by charge type

- Fixed, items and custom: a `sale` with the token or the Customer Vault ID.
- Subscription: the gateway's recurring billing with a custom plan built from the amount and interval, starting today.
- "Save this card" adds the card to the Customer Vault as part of the sale.

## Builder

Two panes. The editor takes about a third of the width and the preview takes the rest. The preview renders the real checkout page component from the configuration being edited, so every change appears immediately. Changes save automatically.

Top bar: checkout name, test or live switch, desktop or phone preview toggle, "Get link".

### Editor sections

1. What you're charging: charge type and its inputs.
2. What you collect: three-way control per standard field, plus custom fields.
3. Content: headline, description, text blocks, consent checkboxes, policy links, thank-you message.
4. Branding: logo, brand color (text color chosen automatically for contrast), font, corner style, light or dark, layout.
5. Payment options: "let customers save their card" and surcharging.

Sections collapse to a one-line summary when not in use.

### Templates

A new checkout starts from one of four templates: invoice payment, product order, donation, membership. The same four seed the checkout list on first run.

### Get link

A panel with the checkout URL, copy button, "open in new tab" and a QR code.

### Developers panel

A tab beside the editor.

- The exact `POST /api/checkouts` request for the current configuration, updating as settings change, with changed lines briefly highlighted.
- Tabs for curl, JavaScript and Python.
- "Run request" sends it and shows the real response with the checkout link.
- A Customer Vault ID field. Setting it makes the preview show that customer's saved card.

## Surcharging

### When it applies

All three must hold: the checkout is live, the merchant enabled surcharging, and the account configuration reports surcharging enabled. Otherwise the checkout page shows nothing about surcharges.

### Account configuration

`GET /api/v4/customer_fees/config` with the v4 key. The builder reads `surcharge.enabled` and `surcharge.value`. A null value means a variable plan and is shown as a 3.00% maximum. On test, the toggle is disabled with "Requires a live account with Surcharge Plus or Premium". On subscription checkouts it is disabled with "Not available for subscriptions yet".

### New card

1. Before a card is entered, a disclosure under the summary: "A surcharge of up to 3.00% applies to credit cards. Debit cards are not surcharged." The figure comes from the account configuration.
2. Collect.js is configured with `price`, `currency`, `state` and `zip`. Its `lookUpCallback` returns the quote as the card number is typed.
3. When `surcharge.allowed` is true, a summary line appears, for example "Credit card surcharge (2.49%) $0.62", and the total and pay button update. The displayed rate is always the quoted one, which can be lower than the account rate.
4. When the reason is `non_credit_card`, the line is removed and a "No surcharge on this card" note shows. For any other reason nothing is shown.
5. When the amount, state or ZIP changes, the page calls `CollectJS.updateSurchargeInputs` (debounced for typed input) so the card stays in place.
6. The final figure is read from the tokenization `callback`, not from the earlier lookup.

### Saved card

The server reads the saved card's BIN from the Customer Vault and calls `POST /api/v4/surcharge/eligibility` with the amount, BIN and billing address. The page shows the result on load. The build must confirm that the vault lookup returns the BIN. If it does not, saved cards are charged without a surcharge.

### At payment

1. The browser sends the token, the card's BIN, the billing address and the surcharge it displayed.
2. The server recomputes the base amount (items, tax and shipping included) and calls the eligibility endpoint itself with `entry_mode: keyed` and `recurring: no`.
3. The surcharge is `max_amount` rounded down to the cent.
4. If the server's figure equals the displayed one, the server charges base plus surcharge and sends the surcharge portion in the gateway's `surcharge` field.
5. If they differ, nothing is charged. The server returns the corrected figure and the page asks the customer to confirm the new total.
6. The eligibility `request_id` is stored with the local payment record.

### Failure behavior

A surcharge check never blocks a sale. If a check errors, times out or returns an unrecognized `applied_cap`, the surcharge is zero.

### Known limits

- The server relies on the BIN reported by the browser, so a technical customer could report a debit BIN to avoid the surcharge. A production version would enforce this inside the gateway.
- The eligibility response includes `surcharge_is_taxable`. The concept ignores it.
- Demonstrating a surcharge needs a real card on the live account.

## Error handling

- Configuration writes that fail validation return 422 with field-level messages, which the Developers panel displays as the API response.
- Gateway declines and errors are mapped to short customer-facing messages. The raw gateway response is logged on the server.
- A missing or invalid key set for a mode is reported in the builder ("Live keys are not configured"), not on the customer page.
- An unknown checkout id shows a designed "This checkout isn't available" page.

## Testing

- Unit tests for amount calculation per charge type, configuration validation, surcharge rounding and the match-or-reconfirm rule.
- API tests for the checkout endpoints and for `pay` against a stubbed gateway.
- Manual run-through on the test gateway for each charge type and for saved cards, and one live run-through for surcharging with a credit and a debit card.

## Build order

Each phase gets its own implementation plan and ends with something that can be shown.

1. Checkout page: configuration schema, storage, the customer page in all three layouts, all four charge types, saved cards and the receipt, paying on the test gateway. Checkouts are created through the API.
2. Builder: checkout list, templates, editor, live preview and "Get link".
3. Developers panel: live request, language tabs and "Run request".
4. Surcharging: account configuration in the builder, quotes on the checkout page, server re-check and receipt line.
