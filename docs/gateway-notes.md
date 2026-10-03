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
