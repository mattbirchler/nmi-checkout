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

## Collect.js integration notes
Observed in Chromium on 2026-10-03 against the test tokenization key, inline variant. No keys recorded here.

- **Styling keys in `configure()` work.** `customCss`, `focusCss`, `invalidCss`, `placeholderCss`, `googleFont` and `styleSniffer: false` all take effect when passed to `CollectJS.configure()`. The `data-*` attributes on the script tag are not needed.
- **A font-family containing a digit is thrown away.** With `"Source Serif 4", Georgia, serif` the whole declaration is dropped and the field renders in Arial, whatever the quoting or fallback stack. Names without digits work (`Inter`, `DM Sans`, `Manrope`, `IBM Plex Sans` all load through `googleFont`). `collectStyle` sends `Source Serif Pro` for that one font (the same typeface under its earlier Google Fonts name, which loads) and drops any other digit-bearing name in favour of the system fallback stack.
- **`:focus-within` does not fire for the iframes.** With a card field focused, `document.activeElement` is the iframe but the wrapper does not match `:focus-within`. Collect.js dispatches bubbling `focus` and `blur` CustomEvents on its iframe element (`#CollectJSInline<field>`; the blur event's `detail` is `{ empty }`). The page listens for those on the wrapper and sets `data-focused`. These events are not in the public docs.
- **The iframe is sized by `customCss.height`.** Collect.js sets the iframe's inline height to match (42px here) and its width to 100%. The iframe page has a transparent background. On the dark theme the iframe element needs `color-scheme: light`, or the browser paints an opaque backdrop behind it.
- **On a slow load the iframe's inline height can be 0.** With every `secure.nmi.com` request delayed by 4 seconds, Collect.js left `style="height: 0px"` on each iframe although the input inside was styled at 42px, so the fields were invisible and could not be clicked. The stylesheet pins the iframe to its wrapper with `height: 100% !important`.
- **A late `timeoutCallback` can belong to an earlier call.** After an early validation failure Collect.js's timer for that call keeps running. The hook ignores a timeout that arrives sooner than `timeoutDuration` after the current call began, and ends every call itself 1.5 seconds after that duration.
- **Validation fires on blur, not while typing.** `validationCallback(field, false, "Field is empty")` for an empty field, and a descriptive message otherwise (for example "Card number must be 13-19 digits and a recognizable card format"). The page maps these to its own wording.
- **An invalid or empty card produces no `callback`.** After `startPaymentRequest()` the failing fields get `validationCallback(..., false, ...)` within about 300ms, and then nothing until `timeoutCallback` at `timeoutDuration`. The hook rejects the pending tokenization on the first failed validation instead of waiting out the timeout.
- **Console errors without wallet options.** On load and on every `configure()`, Collect.js prepares Apple Pay and Google Pay requests and logs "Could not create PaymentRequestAbstraction" unless `country`, `currency` and `price` are present, even when no wallet button exists. The hook passes `US`, `USD` and `0.00` (as `data-*` attributes on the script and as `configure()` keys) to keep the console clean. A surcharge integration would need the real price there (see `surcharging-with-collectjs.md`).
- **Tokens are single use, and a second `startPaymentRequest()` works.** After a decline the page tokenizes again without redrawing the fields, and what the customer typed stays in place.
- **Token response.** `{ token, card: { number: "411111******1111", type: "visa", ... } }`, as the brief describes.
