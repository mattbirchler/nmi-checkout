# Gateway behavior on the test account

Observed with `scripts/probe-gateway.ts` (plus ad hoc raw requests) on 2026-10-03. Gateway host `https://secure.nmi.com`. No keys recorded here.

`scripts/probe-gateway.ts` now reproduces all six checks in one run (it generates its own vault ID, see check 3). Task 7 must follow the adjustments below: generate the vault ID, and take the subscription ID from `transactionid` (the client now maps this).

## Sale
Behaves as expected. `response=1`, `response_code=100`, `responsetext=SUCCESS`, `transactionid` present.

## Decline trigger
Behaves as expected. Amount 0.50 gives `response=2`, `response_code=200`, `responsetext=DECLINE`, with a `transactionid`. Note the code is 200, which is not in the `DECLINES` table, so it falls back to the generic decline message.

## Add to vault with a sale
The gateway does NOT return a generated vault ID: with `customer_vault=add_customer` and no `customer_vault_id`, the sale is approved but the response has no `customer_vault_id`, so `customerVaultId` is null and the ID is unknowable. The probe therefore sends its own `customer_vault_id` (`probe-<timestamp>`). Result: approved, 100, SUCCESS, and the record exists (check 4). The response still carries no `customer_vault_id`, so `customerVaultId` stays null even with our own ID; use the ID we generated. Task 7 must generate the vault ID itself and store it.

## Vault lookup fields
Matches the brief's parser; no parser change needed. The probe prints `{ brand: "visa", last4: "1111", exp: "1029", bin: "411111" }`. Raw values for the Visa test card:
- `cc_number`: `4xxxxxxxxxxx1111` (first digit, then x, then last 4)
- `cc_exp`: `1029` (MMYY)
- `cc_type`: `Visa` (capitalised; the client lowercases it)
- `cc_bin`: `411111` (present)

## Saved card sale
The probe sends `type=sale`, `customer_vault_id`, `stored_credential_indicator=used`, `initiated_by=customer` for the vault ID from check 3. Result: approved, 100, SUCCESS.

## Subscription from a prior sale
The probe sends `recurring=add_subscription`, `source_transaction_id` (from check 1), `plan_payments=0`, `plan_amount=10.00`, monthly frequency params and `start_date` one month out. Result: approved, 100, `Subscription added`. The raw response has no `subscription_id` field; the subscription ID is in `transactionid`. The client maps this (for `recurring=add_subscription` requests, `subscriptionId` falls back to `transactionid`), so the probe prints a non-null `subscriptionId`, equal to the `transactionId`. Confirmed earlier with the Query API (`report_type=recurring`): the subscription exists with that ID, 10.00, until canceled, monthly, next charge one month out. The alternative form with `customer_vault_id` in place of `source_transaction_id` also works and returns the same shape.

## Subscriptions (for the subscription portal)
Checked on the test account on 2026-10-08. No keys recorded here.

- **One subscription:** `query.php` with `report_type=recurring&subscription_id=`. The answer has a `<subscription>` holding a nested `<plan>` (`plan_id`, `plan_name`, `plan_amount`, `plan_payments`, and either `day_frequency` or `month_frequency` with `day_of_month`), then `next_charge_date` (YYYY-MM-DD), `completed_payments`, `attempted_payments`, the billing name and `email` when they were sent at signup, and `cc_number` (masked as `4xxxxxxxxxxx1111`), `cc_exp` (MMYY) and `cc_bin`. There is no card type field: the brand is told from the mask's first digit.
- **An unknown ID returns an empty `<nm_response>`.** So does a cancelled or finished subscription. There is no status field, and the three cannot be told apart.
- **Saved plans:** `report_type=recurring_plans`. `plan_payments` is spelled `until_cancelled` here and `until_canceled` in the subscription report.
- **A plan made by `add_subscription` with plan fields** (how this app's checkouts make them) has a numeric `plan_id` and an empty `plan_name`.
- **Switch plan:** `transact.php` with `recurring=update_subscription`, `subscription_id` and `plan_id`. The amount and frequency change and `next_charge_date` stays. Confirmed from a one-off plan to a saved plan, and between saved plans.
- **Editing the price in place does nothing.** `update_subscription` with `plan_amount` and frequency fields answers "Subscription Updated" and leaves the subscription as it was.
- **Change card:** `update_subscription` with `ccnumber` and `ccexp`. The new card shows on the next read. Nothing is charged and the card is not verified. Not tried with a Payment Component `payment_token`.
- **Cancel:** `recurring=delete_subscription` answers "Recurring Transaction Deleted". The subscription is then gone from the recurring report.
- **A subscription's payments:** the Query API reference documents `subscription_id` on a transaction query ("will return all transactions associated with this subscription"), and passing the subscription ID as `transaction_id`. Both are accepted and both returned an empty list for every subscription on the account, with and without a wide date range. None of the account's 401 transactions has `source=recurring`, so no recurring charge has ever been recorded on it. The portal's billing history follows the documentation and has not been seen against a real charge. Three test subscriptions were due on 11, 13 and 15 October 2026: if the test account runs recurring billing, the query can be checked against one of them.
- **The first payment of a checkout's subscription is not attached to it.** It is a sale made before the subscription exists, so it would not come back under `subscription_id`. The portal adds it from this app's own record.

## Payment Component integration notes
Observed in Chromium on 2026-10-07 with `@nmipayments/nmi-pay-react` 1.1.1 against the test tokenization key. No keys recorded here.

- **One token for the life of the mount.** `onChange` reports `{ token, complete, lookupData? }`. The token is handed out early and stays the same while the customer edits the card. It is good for one sale: after a decline, call the ref's `resetFields()` for a new one.
- **The event that carries `lookupData` says `complete: false`.** It arrives after the fields are complete and must not lower completeness, or a finished card looks unfinished.
- **`lookupData.card`** is `{ number: "411111******1111", bin, exp, type, category, hash }`. No `surcharge` block arrived on these accounts, so the page asks its own server by BIN.
- **The token works with classic `transact.php`** as `payment_token`. NMI's guide uses the v5 REST API. This app has not moved.
- **Apple Pay throws on `http`** ("Trying to start an Apple Pay session from an insecure document"), so the page offers it only on `https`.
- **`onExpressCheckout` does not say which wallet was used**, and returns no contact details. The page keeps asking for the fields it needs.

## Collect.js integration notes (no longer used)
The checkout page used Collect.js until 2026-10-07. Kept for reference.

Observed in Chromium on 2026-10-03 against the test tokenization key, inline variant. No keys recorded here.

- **Styling keys in `configure()` work.** `customCss`, `focusCss`, `invalidCss`, `placeholderCss`, `googleFont` and `styleSniffer: false` all take effect when passed to `CollectJS.configure()`. The `data-*` attributes on the script tag are not needed.
- **A font-family containing a digit is thrown away.** With `"Source Serif 4", Georgia, serif` the whole declaration is dropped and the field renders in Arial, whatever the quoting or fallback stack. Names without digits work (`Inter`, `DM Sans`, `Manrope`, `IBM Plex Sans` all load through `googleFont`). `collectStyle` sends `Source Serif Pro` for that one font (the same typeface under its earlier Google Fonts name, which loads) and drops any other digit-bearing name in favour of the system fallback stack.
- **`:focus-within` does not fire for the iframes.** With a card field focused, `document.activeElement` is the iframe but the wrapper does not match `:focus-within`. Collect.js dispatches bubbling `focus` and `blur` CustomEvents on its iframe element (`#CollectJSInline<field>`; the blur event's `detail` is `{ empty }`). The page listens for those on the wrapper and sets `data-focused`. These events are not in the public docs.
- **The iframe is sized by `customCss.height`.** Collect.js sets the iframe's inline height to match (42px here) and its width to 100%. The iframe page has a transparent background. On the dark theme the iframe element needs `color-scheme: light`, or the browser paints an opaque backdrop behind it.
- **On a slow load the iframe's inline height can be 0.** With every `secure.nmi.com` request delayed by 4 seconds, Collect.js left `style="height: 0px"` on each iframe although the input inside was styled at 42px, so the fields were invisible and could not be clicked. The stylesheet pins the iframe to its wrapper with `height: 100% !important`.
- **A late `timeoutCallback` can belong to an earlier call.** After an early validation failure Collect.js's timer for that call keeps running. The hook ignores a timeout that arrives sooner than `timeoutDuration` after the current call began, and ends every call itself 1.5 seconds after that duration.
- **Validation fires on blur, not while typing.** `validationCallback(field, false, "Field is empty")` for an empty field, and a descriptive message otherwise (for example "Card number must be 13-19 digits and a recognizable card format"). The page maps these to its own wording.
- **An invalid or empty card produces no `callback`.** After `startPaymentRequest()` the failing fields get `validationCallback(..., false, ...)` within about 300ms, and then nothing until `timeoutCallback` at `timeoutDuration`. The hook rejects the pending tokenization on the first failed validation instead of waiting out the timeout.
- **Console errors without wallet options.** On load and on every `configure()`, Collect.js prepares Apple Pay and Google Pay requests and logs "Could not create PaymentRequestAbstraction" unless `country`, `currency` and `price` are present, even when no wallet button exists. The hook passes `US`, `USD` and `0.00` (as `data-*` attributes on the script and as `configure()` keys) to keep the console clean. A surcharge integration would need the real price there (see "Surcharging with Collect.js" in NMI's developer docs).
- **Tokens are single use, and a second `startPaymentRequest()` works.** After a decline the page tokenizes again without redrawing the fields, and what the customer typed stays in place.
- **Token response.** `{ token, card: { number: "411111******1111", type: "visa", ... } }`, as the brief describes.

## Surcharging
Observed with `scripts/probe-surcharge.ts` on 2026-10-03. Base `https://secure.nmi.com/api/v4`, authenticated with the header `Authorization: <v4 key>` and no prefix. Both calls are read-only and create nothing. No keys or account identifiers recorded here.

The probe asks each account for its configuration (`GET /customer_fees/config`), then checks three BINs on a $25.00 amount at a San Francisco, CA address (`POST /surcharge/eligibility`).

- **Live account, configuration.** HTTP 200. Surcharging is enabled, with a fixed `value` of 3 percent (shown as 3.00%).
- **Live account, credit BIN `45463411`.** HTTP 200. `allowed: true`, `max_percent` 2.49, `max_amount` 0.62 (62 cents), `applied_cap: merchant_cap`, `request_id` present.
- **The quoted rate is lower than the configured rate.** The account says 3.00% and the card is quoted 2.49%. The page must show the quoted rate for a card and treat the configured rate only as an "up to" figure.
- **Live account, debit BIN `45397850`.** HTTP 200. `allowed: false`, percent and amount null, `applied_cap: non_credit_card`, `request_id` present.
- **Live account, BIN `411111`.** HTTP 200. `allowed: false`, `applied_cap: non_credit_card`. The usual test card (`4111111111111111`) is listed as "Visa Other" in the API reference and is not surcharged, so it cannot be used to see a surcharge. Use the `45463411` BIN for that.
- **Test account, configuration.** HTTP 200. It reports surcharging enabled, with a `value` of 2.8 percent (shown as 2.80%).
- **Test account, eligibility.** HTTP 403 for all three BINs, so every quote comes back as `unavailable` (no surcharge). The test account's configuration says enabled, but it cannot run an eligibility check on this host. Surcharging never applies to test checkouts in this project, so nothing depends on it.
- **Rounding.** 2.49% of $25.00 is 62.25 cents; the gateway already returns 0.62. The client still rounds `max_amount` down to the cent and never up.

- **Six and eight digit BINs agree.** Probed again on 2026-10-03 with the first six digits of the same two cards. Live, credit `454634`: `allowed: true`, 2.49 percent, 62 cents, `merchant_cap`, the same as `45463411`. Live, debit `453978`: `allowed: false`, `non_credit_card`, the same as `45397850`. This matters because Collect.js reports six digits for a typed card (below).

### Collect.js gives no surcharge block on this account
Observed in Chromium on 2026-10-03 on a live checkout with surcharging on. No keys recorded here.

- **What `lookUpCallback` returns.** `{ number, bin, exp, type, category, hash }`, for example `bin: "454634"` (six digits), `type: "visa"`, `category: "credit"`. There is no `surcharge` key, although `GET /customer_fees/config` reports surcharging enabled for the account and Collect.js does send the amount, currency, state and ZIP with its lookup. The tokenization callback on the test account has the same card fields and no `surcharge` key either.
- **The page falls back to the server.** When a lookup has a BIN and no `surcharge` block, the page asks `POST /api/checkouts/:id/surcharge-quote` with `card: "new"` and that BIN, and the server asks the eligibility endpoint. A `surcharge` block from Collect.js is still used first whenever one is present.
- **When the lookup fires.** Once the number is complete, again when any card field is left, after tokenization, and after `updateSurchargeInputs()` with changed inputs. Not while the number is partly typed and not when it is cleared. One fired just after a number is replaced can describe the previous card; the lookup fired on leaving the field is right. The page shows the latest named answer and checks the BIN again at payment.
- **Why a lookup comes back empty.** Watched on the network on 2026-10-03 (live account, pay requests blocked). Each field event makes Collect.js send two requests side by side: `save_multipart_token` with the field's value, and `lookup`. The save takes roughly 0.5 to 1.5 seconds; a lookup answered before the number's save has landed returns `{ card: { bin: null, type: null, ... } }` within about 150 ms. Typing a number and moving on sends four such pairs within 250 ms. Usually one or two of the lookups are answered late (2 to 2.5 seconds) and name the card; in about 1 run in 25 all four came back empty and Collect.js then asked nothing more until another card field was left. Answers also arrive out of order, so an empty answer can follow a named one. The same thing happens around tokenization: the click re-saves every field and looks up twice, and an empty answer to an earlier lookup can land after the token. That is what cleared the brand mark and the surcharge after a payment answer.
- **What the page does about it.** An empty lookup is treated as no news: the card in hand stays. The card is forgotten only when the number field is known to be empty (the `blur` event on the iframe with `detail.empty`, or `validationCallback("ccnumber", false, "Field is empty")`; Collect.js sends no validation callback for a partly deleted number until the field is left). While a complete number has no named card, the pay button says "Checking for a card surcharge". If no card has been named 1.5 seconds after the number validated, the page calls `updateSurchargeInputs()`, at most twice.
- **`updateSurchargeInputs()` only looks up when something changed.** Called with the inputs Collect.js already holds it sends nothing. Called with any different value it sends one `lookup`, answered in about 250 ms. So the first nudge sends the amount written as `25.000` in place of `25.00`, and the second sends `25.00` again.
- **Limit: the BIN comes from the browser.** A new card with no BIN, or a wrong BIN sent by a modified browser (a debit BIN in place of a credit one), carries no surcharge. This can only undercharge, never overcharge: the customer is only ever charged the total the page showed, and the server's quote is capped at 4 percent of the amount.

### The surcharged sale (not run against the gateway)
No surcharged sale has been submitted: surcharging only applies on live checkouts, and no sale is ever made on the live account. What the server sends is taken from "Surcharging with Collect.js" in NMI's developer docs (the guide is not kept in this repository), step 4: "Your server sends `amount` (base plus surcharge) and `surcharge` (the surcharge portion) through to the NMI Payment API on the transaction request."

- **Parameters.** On a $25.00 sale with a 62 cent surcharge: `type=sale`, `amount=25.62`, `surcharge=0.62`. Both are dollars with two decimals. `surcharge` is left out entirely when there is none. `tax` and `shipping` are sent as before and are not changed by the surcharge.
- **What the surcharge is quoted on.** The eligibility reference calls `amount` the "transaction subtotal before any surcharge", and the Collect.js guide calls `price` "the pre-surcharge base amount". This project reads both as everything the customer pays apart from the surcharge, so an items checkout is quoted on items plus tax plus shipping. If the gateway means the items alone, surcharges on orders with tax or shipping would come out slightly high (though never above the 4% ceiling the client enforces).
- **The server's quote decides.** At payment the server asks the eligibility endpoint itself (new card: the BIN from tokenization; saved card: the BIN on the vault record) and charges only if its figure equals the one the page showed. Otherwise nothing is charged and the page is sent the new total to confirm.
