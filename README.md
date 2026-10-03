# NMI Checkout

A hosted checkout page for NMI merchants: you describe a checkout as JSON, and customers pay it at a link. This is a concept build, one Bun server with a React page, that takes real payments on the NMI test gateway.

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

A checkout uses the test keys unless its configuration says `"mode": "live"`. All three keys for a mode must be present, or checkouts in that mode show "This checkout isn't able to take payments right now."

**The live keys charge real cards.** Never use a live checkout for a test payment. Everything in this README uses test mode, which is the default.

## Run

```bash
bun run dev     # the API and the page on http://localhost:3000
bun run seed    # in a second shell: creates four sample checkouts and prints their links
```

Set `PORT` to use another port. `bun run seed` reads `BASE_URL` if the server is somewhere else.

The database is `data/checkout.sqlite`. It is created on start and safe to delete. Delete it after pulling a change to the payments table, because there are no migrations yet.

```bash
bun test            # unit and API tests (the gateway is stubbed)
bun run typecheck
```

## Create a checkout

Post a configuration to the API. The response has the checkout's `id` and the `url` to send to a customer.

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

Amounts are in cents. The other charge types are `items` (line items with tax and shipping), `custom` (the customer chooses the amount) and `subscription`. There is a working example of each in `src/shared/templates.ts`, which `scripts/seed.ts` posts. The full schema is in `src/shared/config.ts`.

Other endpoints:

- `GET /api/checkouts` lists checkouts, and `GET /api/checkouts/:id` returns one.
- `PATCH /api/checkouts/:id` merges a partial configuration into an existing checkout. Receipts for payments already made do not change.

## Test cards

| | |
|---|---|
| Card number | `4111111111111111` |
| Expiration | any future date, for example `10/29` |
| Security code | `999` |

An amount under $1.00 is declined, which is how to see the decline message.

## What works in this phase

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

- The builder: a visual editor with a live preview, the checkout list, templates in the interface, and "Get link" with a QR code.
- The Developers panel, which shows the API calls behind each checkout.
- Surcharging. The configuration has a `surcharge.enabled` flag, but it is rejected on test and subscription checkouts and nothing reads it yet.
- Email receipts, refunds, and changes to the payments table without deleting the database.
