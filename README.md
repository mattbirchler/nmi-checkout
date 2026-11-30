# NMI Checkout

A hosted checkout page for NMI merchants: you build a checkout in the browser (or describe it as JSON), and customers pay it at a link. This is a concept build, one Bun server with a React frontend, that takes real payments on the NMI test gateway. On a live account it can also add a surcharge to credit card payments where that is allowed.

## Setup

You need [Bun](https://bun.sh). The project was built with Bun 1.4.

```bash
bun install
```

The gateway keys can be given in two ways:

- **In the builder.** Start the server and open it. With no keys yet, it asks for them on a "Connect your NMI account" screen, for the test account, the live account or both. They can be replaced or removed later from **API keys** in the top bar of the checkouts page. Keys saved this way are encrypted in the database and are never sent back to the browser.
- **In `.env`.** Copy `.env.example` to `.env` in the project root and fill in these five variables. Bun loads `.env` on start. The file is gitignored, so keep it that way. Keys saved in the builder take the place of these for that mode.

| Variable | What it is |
|---|---|
| `TEST_API` | Security key for the test gateway account. Stays on the server. |
| `TEST_PUBLIC` | Tokenization key for the test account. Sent to the browser. |
| `LIVE_API` | Security key for the live gateway account. Stays on the server. |
| `LIVE_V4` | v4 API key for the live account. Stays on the server. Used for surcharging: the account's settings and the check of each card. Both are read-only. |
| `LIVE_PUBLIC` | Tokenization key for the live account. Sent to the browser. |

A checkout uses the test keys unless it is switched to Live (`"mode": "live"` in its configuration). The test account needs no v4 key, because nothing is surcharged in Test. In `.env` all three live keys must be present. In the builder the live v4 key is optional: without it everything works except surcharging. A mode with no keys shows "This checkout isn't able to take payments right now" on its checkouts, and without live keys the builder's Live switch says they are needed and leaves the checkout in Test.

**The live keys charge real cards.** Never use a live checkout for a test payment. Everything in this README uses test mode, which is the default, except [Surcharging](#surcharging), which needs a live checkout and says how to look at it without paying.

## Run

```bash
bun run dev     # the API and the page on http://localhost:3000
```

Set `PORT` to use another port. The first time a database is used the server adds four sample checkouts (one per template) and logs how many. That happens once per database: samples you delete stay deleted.

The database is `data/checkout.sqlite`, beside `data/keys.secret`, which encrypts keys saved in the builder. Both are created on start and safe to delete (deleting either forgets the saved keys). Columns added to an existing table later are added automatically on start, so an older database keeps working without being deleted.

### Who can reach what

The builder is only for the machine running the server. The list of checkouts, the builder, the templates, the account's surcharge settings and every request that creates, reads, changes or deletes a checkout answer only to requests from this machine (`localhost`). From any other device they return `403`, and the page says "The builder is only available on the computer running it."

The customer's side is open to the network: the checkout page, its surcharge quote, the payment and the receipt. That is what lets you pay a checkout from a phone: the QR code in **Get link** points at this computer's address on the network.

To use the builder from another device, start the server with `ALLOW_REMOTE_BUILDER=1`. **Only do that on a network you trust.** The API has no authentication, so with that setting anyone who can reach the server can read, change and delete every checkout, and switch one to Live. The server logs a warning when it starts this way.

The check uses the address of the connection. If you put a tunnel or a reverse proxy in front of the server on the same machine, every request arrives from `localhost` and the builder is open to whoever can reach the tunnel. Do not expose this concept build that way.

### Limits

Each address can make 10 payment requests and 30 surcharge quotes a minute per checkout. Past that the server answers `429`, nothing is charged, and the checkout page says "Too many attempts. Wait a minute and try again." The customer's attempt is kept, so trying again later cannot charge twice. A checkout takes at most 10 custom fields. The limits live in memory and start again when the server restarts.

```bash
bun test            # unit and API tests (the gateway is stubbed)
bun run typecheck
```

## Build a checkout

Open `http://localhost:3000`. The first page lists your checkouts, each with a miniature of its page, what it charges, and whether it is in Test or Live.

1. Choose **New checkout** and pick a template: invoice payment, product order, donation or membership. The builder opens with the editor on the left and the real checkout page on the right.
2. Edit it. There are six sections: what you're charging, what you collect, content, branding, payment options (Apple Pay and Google Pay, saving a card, and [surcharging](#surcharging)), and after payment (emailing a receipt, where the customer goes next, and for a subscription, a link to a [subscription portal](#subscription-portals)). In a line items checkout, **Add from Product Manager** picks a product from your gateway account, and its name and price then follow that product. The preview changes as you type, and there is no save button: changes save on their own and the top bar says "Saved". If a value can't be saved, the top bar says "Fix the highlighted fields"; click it to go to the field.
3. Click the name in the top bar to rename the checkout. The two icons in the middle of the bar switch the preview between a desktop window and a phone.
4. Choose **Get link**. You get the checkout's address with a button to copy it, a button to open it in a new tab, and a QR code to scan with a phone. To pay from a phone on the same Wi-Fi, scan the code: there is no address to type. With the builder open on `localhost`, the code holds your computer's network address (the dialog shows it, with a button to copy it), while the link at the top stays the `localhost` one that works on this computer. If the computer has no network address, the dialog says "This code opens on this computer only." The checkout page and the receipt are served to any device. The builder is not: see [Who can reach what](#who-can-reach-what).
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

This is a concept API with no authentication, which is why it only answers to the machine running the server (see [Who can reach what](#who-can-reach-what)). A production integration would also send your API key.

The builder's **Developers** tab writes this request for the checkout you are editing, as curl, JavaScript or Python, and keeps it up to date as you change settings: the lines that changed light up for a moment. It sends only what differs from the defaults, so it stays short. **Run request** posts it and shows the real response, with a link to the checkout it created (named after yours, with "(API)" on the end). If a field in the editor isn't valid, the response is the API's own `422` with the fields to fix.

To offer a returning customer their saved card, pass their Customer Vault ID as `customer.vaultId`. The Developers tab has a field for it, says which card it found, and shows that card in the preview. The vault ID never reaches the checkout page: the customer sees only the card's brand, last four digits and expiry.

**Do not put a Customer Vault ID on a checkout you share in Live mode.** Anyone who has the link can pay with that saved card, because the link is the only thing the page asks for. A vault ID belongs on a checkout made for one customer and sent only to them, and in this concept build it belongs in Test.

If you already know who the customer is, send what you know as `customer.details` and the page starts with it filled in, so the customer types only their card:

```json
"customer": {
  "details": {
    "name": "Ada Lovelace",
    "email": "ada@example.com",
    "billing": { "address1": "1 Main St", "city": "Lawrence", "state": "KS", "zip": "66044" }
  }
}
```

It takes `name` (the name on the card), `email`, `phone`, `company`, `billing` and `shipping`. Every part is optional, the customer can change any of it, and a state can be a code or a name. A detail is shown only if the checkout has that field turned on. **Anyone who has the link can read these details**, so send them only on a checkout made for that one customer.

Every control on the checkout page carries its field path as `name` and `data-field` (`email`, `billing.state`, `custom.<id>` and so on, the same paths the API reports errors against), and the pay button is `[data-action="pay"]`. Browser tests and agents can find fields by those.

### Level II and Level III data

Every sale goes to the gateway with what a card needs for Level II and Level III rates: the tax (always, `0.00` when there is none), shipping, the delivery ZIP, the order ID and PO number, and one line item for each thing sold with its code, description, quantity, unit cost, total and tax. A charge that is not a list of items goes as a single line. Nothing extra is needed for this, and none of it is shown to the customer.

To make that data your own, add any of these:

```json
"charge": {
  "type": "items",
  "items": [
    { "name": "Stoneware mug", "unitAmount": 2800, "quantity": 2,
      "productCode": "MUG-12", "commodityCode": "48236900", "unitOfMeasure": "EACH", "taxAmount": 462 }
  ],
  "tax": 462,
  "commodityCode": "5499"
},
"references": { "orderId": "10432", "poNumber": "PO-77" }
```

- `productCode` is your own code for the item. Left out, it is the SKU of a Product Manager item, or the line's place in the order (`001`, `002`).
- `commodityCode` on an item, and the 4 character one on the charge for the order as a whole, come from your processor's list.
- `unitOfMeasure` defaults to `EACH`.
- `taxAmount` is the part of the order's `tax` on that line. It does not change what is charged, and the lines cannot add up to more than `tax`. When no line has one, the order's tax is shared among the lines by price.
- `"taxExempt": true` on the charge tells the gateway the order is exempt from sales tax. It cannot be combined with a tax amount.
- `references.orderId` and `references.poNumber` set the sale's order ID and PO number, and come back on the receipt. Use them, or ask the customer with `fields.orderId` and `fields.poNumber`, not both.

Whether a sale then earns a Level II or III rate also depends on the card and on your processor, which a test account cannot show.

To add a surcharge on credit cards, send `"surcharge": { "enabled": true }`. It is accepted only together with `"mode": "live"` and `"fields": { "billingAddress": "required" }`, and never on a subscription. Anything else comes back as a `422` that names the field. See [Surcharging](#surcharging).

A line item can come from the gateway's Product Manager. Send its SKU and quantity alone and the server fills in the name, price and tax from the product:

```json
"charge": { "type": "items", "items": [
  { "sku": "0001", "quantity": 2 },
  { "name": "Gift wrap", "unitAmount": 300, "quantity": 1 }
] }
```

An item with a `sku` stays linked: the checkout page and the charge use the product's price as it is now (its cost less its discount, plus its tax for each unit), read from Product Manager and remembered for a minute. If the gateway cannot be reached, or the product has been deleted, the item is charged at the price saved with it. Only products priced in US dollars can be used. A SKU that Product Manager does not have comes back as a `422` on that item.

Five more settings:

- `"fields": { "orderId": "required", "poNumber": "optional" }` asks the customer for their own order ID and PO number (`"off"`, `"optional"` or `"required"`). They are sent to the gateway as the sale's `orderid` and `ponumber` and shown on the receipt. Without an order ID from the customer, the sale's order ID is this app's payment ID. With one, the payment ID is sent as merchant defined field 20.
- `"receipt": { "email": true }` has the gateway email the customer its receipt. It needs `"fields": { "email": "required" }`, which is the default.
- `"redirects": { "successUrl": "https://example.com/thanks" }` sends the customer to your page after they pay, in place of the receipt page, with `payment_id` and `transaction_id` added to the address. Those are for looking the payment up, and prove nothing on their own: check the transaction with the gateway before you ship anything. The receipt page still exists at its own address.
- `"redirects": { "cancelUrl": "https://example.com/cart" }` adds a "Cancel and go back" link to the checkout page.
- `"wallets": { "applePay": true, "googlePay": true }` offers Apple Pay and Google Pay above the card fields. Both are on unless set to `false`. See [Apple Pay and Google Pay](#apple-pay-and-google-pay).

Amounts are in cents. The other charge types are `items` (line items with tax and shipping), `custom` (the customer chooses the amount) and `subscription`. There is a working example of each in `src/shared/templates.ts`, which the server uses to seed a first run. The full schema is in `src/shared/config.ts`.

Other endpoints:

- `GET /api/checkouts` lists checkouts, and `GET /api/checkouts/:id` returns one.
- `PATCH /api/checkouts/:id` merges a partial configuration into an existing checkout. Receipts for payments already made do not change.
- `DELETE /api/checkouts/:id` deletes a checkout. Its link stops working, and receipts for payments already made stay.
- `GET /api/account` returns `{ "modes": { "test", "live" }, "lanOrigin" }`: whether each mode has its keys, and where a phone on the same network finds the server (`http://<address>:<port>`, or `null`). The builder uses it for the Live switch and the QR code.
- `GET /api/templates` returns the four templates as complete configurations.
- `GET /api/products?mode=test` (or `mode=live`) returns `{ "available", "products": [{ "sku", "name", "unitAmount", "unitTax", "currency", "imageUrl" }] }`: that account's Product Manager, with prices in cents. `available` is false when the mode has no keys or the gateway could not be asked. The builder uses it for its product picker.
- `GET /api/checkouts/:id/saved-card` returns `{ "savedCard": { "brand", "last4", "exp" } }` for the checkout's vault ID, or `{ "savedCard": null }`. It is what the builder uses, and it never returns the vault ID.
- `GET /api/account/surcharge?mode=live` (or `mode=test`) returns `{ "available", "enabled", "displayPercent" }`: whether that account can surcharge, and the most it adds, as `"3.00"`. `available` is false when the mode has no keys or the gateway could not be asked. The builder uses it to decide whether the surcharge switch can be turned on.
- `POST /api/checkouts/:id/surcharge-quote` returns `{ "surcharge", "percent", "reason" }` for a card: the surcharge in cents and its rate. The body has the billing address, `"card": "new"` with `"bin"` (the first 6 to 8 digits of the number) or `"card": "saved"`, and `customAmount` on a checkout where the customer chooses the amount. It is what the checkout page uses. It charges nothing.

## Test cards

| | |
|---|---|
| Card number | `4111111111111111` |
| Expiration | any future date, for example `10/29` |
| Security code | `999` |

An amount under $1.00 is declined, which is how to see the decline message.

## Apple Pay and Google Pay

The card fields and the wallet buttons are drawn by NMI's Payment Component (`@nmipayments/nmi-pay-react`). A card, Apple Pay and Google Pay all end the same way: the component hands the page a payment token, and the server sends that token to the gateway as a sale.

- **Turning them on.** Both are on for a new checkout. The switches are in the builder under **Payment options**, and in the API as `wallets`.
- **Where they don't appear.** On a subscription, and on a checkout with surcharging on (a wallet does not say which card is inside it before the customer approves, so there is no surcharge to show them first). The builder says so beside the switches.
- **What the customer does.** They press the wallet button and approve in the wallet's own sheet. If the form on the page is complete, the payment goes through at once. If something required is missing, the page says "Your wallet payment is approved. Fill in the highlighted fields, then press Pay to finish." and keeps the approval until they do. "Use a card instead" drops it.
- **A wallet payment is never saved** to the Customer Vault, and "Name on card" is not asked for.
- **Apple Pay needs setting up.** It shows only on `https`, in a browser that has Apple Pay, and only once the page's domain is registered for Apple Pay in the gateway account (Settings, then Apple Pay). It never shows on `localhost`. Google Pay needs it switched on for the account.

Not tested here: a real wallet approval from start to finish. The buttons render and the page was driven with a stand-in approval, but no real Apple Pay or Google Pay payment has been run. Try one on the hosted address before showing it.

## Subscription portals

A subscription portal is a page where a subscriber manages their own subscription: sees their plan, switches plans, updates their card, cancels, and sees what they have paid. It is not a checkout, and nobody pays at it. It is built for API integrators who would otherwise have to write that interface themselves: one API call returns a private link for one subscriber.

**Make one.** On the checkouts page, under **Subscription portals**, choose **New portal**. The editor works like a checkout's: settings on the left, the subscriber's page on the right with a made-up subscriber in it.

- **What subscribers can do** has a switch for each action: switch plans, update their card, see billing history, and cancel. Under "Switch plans" you tick the plans a subscriber may move between, from the saved plans in your gateway account.
- **Content** sets the headline, a description, and a link back to your own site.
- **Branding** is the same as a checkout's.

A portal is in Test or Live, like a checkout, and manages subscriptions in that account. Switching mode clears the plans you ticked, since they belong to the other account.

**Get a subscriber's link.** A checkout has one link for everyone. A portal has one link per subscriber. In the editor, **Get link** asks for a subscription ID (or lets you pick from the account's subscriptions) and shows that subscriber's link. From code:

```sh
curl -X POST http://localhost:3000/api/portals/po_abc123/links \
  -H "Content-Type: application/json" \
  -d '{ "subscriptionId": "1234567890" }'
```

```json
{ "id": "ml_8sK2", "url": "http://localhost:3000/m/3fQ...", "expiresAt": null }
```

- It works for any subscription in the account, however it was created.
- The link is shown this once. Only a hash of it is stored, so keep it or ask for another.
- `"expiresIn": 3600` (seconds, from a minute to a year) makes a link that stops working. Without it a link lasts until it is revoked with `DELETE /api/portals/:id/links/:linkId`.
- A subscription ID the account does not have is a `422`.
- Anyone who has the link can manage that subscription. There is no login.

**Link a subscription checkout to a portal.** In a subscription checkout's **After payment** section, turn on **Let subscribers manage their subscription** (in the API: `"manage": { "portalId": "po_abc123" }`). Each new subscriber's receipt then carries a "Manage your subscription" link, made for them at payment.

**What each action does at the gateway.**

- **Switch plans** moves the subscription to one of the saved plans you offered. The next payment date stays where it was, so the new price starts from the next payment. There is no partial refund or catch-up charge.
- **Update card** replaces the card on the subscription. Nothing is charged at that moment.
- **Cancel** deletes the subscription at the gateway at once. It cannot be undone, and the gateway keeps no record of it, so this app remembers the cancellation and the page then says "You won't be charged again. Your plan runs until" the date the next payment was due.
- **Billing history** lists the subscription's payments. For a subscription started on one of this app's checkout pages it includes the first payment, with a link to its receipt.

The server checks every action against the portal's switches, so switching one off is a real refusal and not only a hidden button.

### Known limits

- **Card numbers pass through this server.** To update a card, the subscriber types the number and expiry into this page, and the server passes them to the gateway. They are held for that one request only: never stored, never logged, never sent back. This is a stopgap. On the checkout page, card numbers never reach this server at all, and the portal should move to the same Payment Component.
- **Billing history from the gateway has not been seen against a real recurring charge.** It is built to NMI's Query API documentation (`subscription_id` on a transaction query). The test account has never run a recurring charge, so there was nothing for it to return. See `docs/gateway-notes.md`.
- **A subscription can only move to a saved plan.** The gateway does not let a subscription's price be edited in place. A subscription started on a checkout page here has a one-off plan, so it can switch to a saved plan but not back.
- **Nothing tells your system about a change.** After a subscriber switches or cancels, read the subscription from the gateway, or use the gateway's own recurring webhooks.
- **No API tokens yet**, as with checkouts: the request above works from the builder's Developers tab but not from your own server.
- **On a hosted server's shared test account, a visitor can only link their own subscriptions.** Every visitor without keys of their own works on the same lent test account, so the builder does not list that account's subscriptions there, and a link is only made for a subscription one of the visitor's own checkouts started. A workspace on its own keys can link any subscription in its account.

## Surcharging

A surcharge is a fee added to a credit card payment to cover the cost of accepting the card. A checkout adds one only when all of these hold:

- The checkout is in **Live**. Nothing is ever surcharged in Test.
- The live account is enrolled in surcharging (Surcharge Plus or Premium). The server asks the gateway.
- The charge is not a subscription.
- The billing address is required, because what a card may be surcharged depends on where the customer is.

**Turning it on.** In the builder, switch the checkout to Live, open **Payment options** and turn on **Add a surcharge on credit cards**. The line under the switch gives the most a card can be charged: "Up to 3.00% on credit cards. Each card's rate can be lower, and debit cards are never surcharged." Turning it on also sets the billing address to Required and says so, and the billing address then stays at Required in "What you collect" until the switch is off again. When the switch cannot be turned on it says why: the checkout is in Test, it is a subscription, the account is not enrolled, or the account's settings could not be read. Switching the checkout back to Test, or changing it to a subscription, turns surcharging off and says so. The Developers tab shows `"surcharge": { "enabled": true }` in the request. A checkout with surcharging on is marked "Surcharge" in the list.

**What the customer sees.** Before a card is entered, the summary says "A surcharge of up to 3.00% applies to credit cards. Debit cards are not surcharged." The builder's preview shows the page at this point. Once a credit card number is typed, that sentence gives way to the card's own surcharge: a line above the total with its rate, and a total and pay button that include it. The rate is the one quoted for that card, which can be lower than the account's maximum. While the card is being checked, the pay button says "Checking for a card surcharge". For a debit or prepaid card the same place in the summary says "No surcharge on this card." and the total stays as it was. Everything about the surcharge is said in the summary, in one place. The receipt shows the surcharge as its own line.

**The server checks again.** The amount on the page is never trusted. When the customer pays, the server asks the gateway what this card may be surcharged and charges only if the answer matches what the page showed. If it does not match (the card changed, the address changed, or the rate did), nothing is charged and the customer is shown the new total and asked to confirm it. A customer is never charged a total they did not see.

**Safety limits.** A surcharge is never more than 4% of the amount: a quote above that is treated as no surcharge. The quoted amount is rounded down to the cent, never up. A check that fails or times out means no surcharge, and never stops a payment. The page itself waits at most 4 seconds for a card's surcharge. After that it shows the amount without one and lets the customer pay. The server's own check at payment is the backstop: if it finds a surcharge the page did not show, nothing is charged and the customer is asked to confirm the new total.

**Where the figure comes from.** NMI's Payment Component tells the page which card was typed (its first digits and whether it is credit or debit). The page then asks this server (`POST /api/checkouts/:id/surcharge-quote`) with those first digits, and the server asks the gateway's eligibility check. A debit or prepaid card is never asked about. The details are in `docs/gateway-notes.md`.

### Try it without paying

**A live checkout charges real cards. Do not press the pay button.** Typing a card number only looks the card up. Nothing is charged until the pay button is pressed.

1. In the builder, make a checkout with a one-time amount of $25.00, switch it to Live and turn the surcharge on.
2. Choose **Get link** and open the checkout.
3. Fill in a billing address in a state that allows surcharging, for example San Francisco, CA 94105.
4. Type a card number that starts with `454634` (a credit card) and leave the field. The summary shows "Credit card surcharge (2.49%)" of $0.62 and a total of $25.62. Any 16 digits with that start and a valid check digit will do. Do not use a real card.
5. Replace it with a number that starts with `453978` or `411111`. These are not treated as credit cards, so the summary says "No surcharge on this card." and the total goes back to $25.00.
6. Close the page without paying, and switch the checkout back to Test.

### Known limits

- The first digits of a typed card reach the server from the browser. A changed browser could send a debit card's digits for a credit card and avoid the surcharge. It can only lower the charge, never raise it: the customer pays the total the page showed, and the server caps what it accepts.
- The account's `surcharge_is_taxable` setting is ignored. Tax is whatever the checkout's configuration says.
- Not available on subscriptions or in Test.
- A surcharged payment has never been sent to the live gateway from this project, because no live payment is ever made from it. The quotes above are real. The sale itself is covered by tests against a stand-in gateway only.

## Hosting it

The same server can run on the internet so that anyone with the address can try it. It is "hosted" when it knows its public address, and then it behaves differently in four ways:

- **Each visitor gets their own workspace, on a shared test account.** With `TEST_API` and `TEST_PUBLIC` set on the server, a first visit goes straight to the builder with four sample checkouts, and every visitor's test payments run on that one test gateway account. Nobody sees another workspace's checkouts or keys. Without those two variables, a first visit shows the "Connect your NMI account" screen instead.
- **Live payments need the visitor's own keys.** The server's `LIVE_*` variables are ignored when hosted, so a live checkout takes nothing until its owner adds live keys under **API keys**. A visitor can also swap the shared test account for their own there.
- **A workspace belongs to a browser.** It is found by a cookie (HttpOnly, a year long). There are no accounts or passwords, so another browser, or the same one after its cookies are cleared, starts again. **API keys** has a button that deletes the workspace with its keys and checkouts.
- **Saved keys are encrypted** with AES-256-GCM under `KEYS_SECRET`, which the server will not start without. A copy of the database alone does not give up the keys. Changing the secret makes every saved key unreadable, and people have to enter theirs again.
- **The caller's address comes from the host's proxy**, which is what the rate limits count by and what the gateway is told for its fraud checks. On Railway that is the `X-Real-IP` header, used without being asked. Anywhere else, name the header in `CLIENT_IP_HEADER`, and only if the proxy is the only way to reach the server. Changes to a workspace are refused unless they come from the site's own pages.

A security key is checked with the gateway when it is saved, by a query that reads nothing and charges nothing. Saving keys is limited to 10 tries a minute per address. A hosted server makes at most 2,000 workspaces, each holding at most 200 checkouts. Nothing removes a workspace whose browser never comes back, so its keys stay sealed in the database until it is deleted by hand.

### On Railway

1. Create a project from this repository. `railway.json` sets the start command (`bun run start`) and the health check.
2. Add a **volume** to the service, mounted anywhere (`/data` is fine). The database goes there. Without one, every deploy starts empty, and the server says so in its log.
3. Add three variables: `KEYS_SECRET` (at least 32 random characters, `openssl rand -base64 48` makes one), and `TEST_API` and `TEST_PUBLIC` for the test account every visitor starts on.
4. Under Networking, generate a domain. The server reads its address from it. For a custom domain, set `PUBLIC_URL` to that address instead.

Leave the `LIVE_*` keys out: they would be ignored.

| Variable | When hosted |
|---|---|
| `KEYS_SECRET` | Required. Encrypts the keys visitors save. |
| `TEST_API`, `TEST_PUBLIC` | The shared test account. Left out, each visitor is asked for their own keys first. |
| `PUBLIC_URL` | The address people open. Read from Railway's domain when left out. |
| `DATA_DIR` | Where the database is kept. Read from Railway's volume when left out. |
| `CLIENT_IP_HEADER` | The proxy header that carries the caller's address. `x-real-ip` on Railway when left out. |
| `PORT` | Set by the host. |

**This is still a concept build.** Anyone who opens the address gets a workspace and can run test payments on the shared test account, look up a Customer Vault ID in it, and, with their own live keys, take real payments. Share the address only with people you mean to. The Developers panel's snippets call the API with the browser's cookie, so they run from the panel but not from your own terminal: there are no API tokens yet.

## What works

- The builder: a list of checkouts, four templates, a visual editor with a live preview of the real page at desktop and phone sizes, automatic saving, and "Get link" with a QR code.
- The Developers panel: the exact API request for the checkout being edited in curl, JavaScript and Python, updated live with the changed lines highlighted, a "Run request" button that shows the real response, and a Customer Vault ID field that puts the customer's saved card in the preview.
- Four charge types: a fixed amount, line items with tax and shipping, an amount the customer chooses (with a minimum and suggested amounts), and a subscription.
- The amount is always worked out on the server from the stored configuration. The pay request carries the total the page showed, and the server only compares it with its own: if the checkout was edited after the page loaded and the two differ, nothing is charged and the customer is asked to reload the page. No total sent by the browser is ever used as the amount.
- Card fields from NMI's Payment Component, themed to match the page. Card numbers never reach this server.
- Apple Pay and Google Pay buttons from the same component, on one-time checkouts without surcharging. See [Apple Pay and Google Pay](#apple-pay-and-google-pay).
- Three layouts (split, centered, compact), light and dark themes, the merchant's color, font, corners and logo, and a phone layout for each.
- Line items picked from the gateway's Product Manager, which keep following the product's name, price and tax, alongside items typed in by hand.
- Optional and required fields: email, phone, company, order ID, PO number, billing and shipping address, custom text, dropdown and checkbox fields, consent checkboxes, text blocks and policy links.
- Saving a card to the Customer Vault, and paying with a saved card.
- Surcharging on live checkouts: one switch in the builder, a notice on the checkout before a card is entered, the card's own surcharge and new total once it is, a second check on the server at payment, and the surcharge on the receipt. To see it: a live checkout with the switch on, a credit card number typed in, and no payment unless you mean to charge a real card. See [Surcharging](#surcharging).
- Subscriptions through NMI recurring billing: the first payment is charged at checkout and the schedule starts one interval later.
- Subscription portals: a page where a subscriber switches plan, updates their card, cancels and sees their payments, reached by a private link made in the builder or by one API call. See [Subscription portals](#subscription-portals).
- Declines keep what the customer typed. A payment whose outcome is unknown locks the form so it cannot be charged twice, and a repeated request for the same attempt is never charged again.
- A receipt page that can be printed. It is a snapshot taken at payment time.
- After payment: the gateway's own receipt emailed to the customer, a success link that replaces the receipt page, and a cancel link on the checkout.
- A test mode ribbon, a loading skeleton, a "This checkout isn't available" page, and a "Couldn't load this page" page with a button to try again when the checkout could not be fetched.
- Keys entered in the browser: a first-visit screen for the test and live accounts, and an API keys dialog to replace or remove them later. See [Setup](#setup).
- Hosting: a workspace per browser with its own encrypted keys and checkouts. See [Hosting it](#hosting-it).
- On your own computer, merchant routes answer only to the machine running the server, and the customer's payment and surcharge quote requests are rate limited. See [Who can reach what](#who-can-reach-what).

## Not yet built

- Surcharging on subscriptions.
- In a subscription portal: tokenized card entry, a login, pausing, proration, and resubscribing after a cancel.
- Apple Pay and Google Pay on subscriptions and on surcharging checkouts.
- Refunds.
- Products in currencies other than US dollars, and product images on the checkout page.
- Accounts, and API tokens for calling the API from your own code. On your own computer the builder answers only that machine. When hosted, a workspace is tied to one browser by a cookie.
