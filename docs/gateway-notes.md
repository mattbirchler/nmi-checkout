# Gateway behavior on the test account

Observed with `scripts/probe-gateway.ts` (plus ad hoc raw requests) on 2026-10-03. Gateway host `https://secure.nmi.com`. No keys recorded here.

Summary: checks 1, 2 and the vault lookup format behave as labelled. Checks 3, 5 and 6 need adjustments (below) before Task 7.

## Sale
Behaves as expected. `response=1`, `response_code=100`, `responsetext=SUCCESS`, `transactionid` present.

## Decline trigger
Behaves as expected. Amount 0.50 gives `response=2`, `response_code=200`, `responsetext=DECLINE`, with a `transactionid`. Note the code is 200, which is not in the `DECLINES` table, so it falls back to the generic decline message.

## Add to vault with a sale
Does NOT behave as labelled. With `customer_vault=add_customer` and no `customer_vault_id`, the sale is approved (`response=1`, `100`, `SUCCESS`) but the response carries NO `customer_vault_id` (the raw body has no such field), so `customerVaultId` is null and the generated vault ID is unknowable. Working form: supply our own `customer_vault_id` in the request (a generated unique string). With that, the sale is approved and the vault record exists (confirmed by a Query API lookup). Task 7 must generate the vault ID itself and store it. A standalone `customer_vault=add_customer` with an explicit ID also works (`responsetext=Customer Added`, empty transactionid).

## Vault lookup fields
Matches the brief's parser; no parser change needed. Raw values for the Visa test card:
- `cc_number`: `4xxxxxxxxxxx1111` (first digit, then x, then last 4)
- `cc_exp`: `1029` (MMYY)
- `cc_type`: `Visa` (capitalised; the client lowercases it)
- `cc_bin`: `411111` (present)
- `customer_vault_id` is also returned inside `<customer>` as a child element and an `id` attribute.

## Saved card sale
Not exercised by the probe itself (it skips check 5 when check 3 yields no vault ID). Verified separately using an explicit vault ID: `type=sale`, `customer_vault_id`, `stored_credential_indicator=used`, `initiated_by=customer` gives `response=1`, `100`, `SUCCESS`.

## Subscription from a prior sale
Partly as labelled. Request with `recurring=add_subscription`, `source_transaction_id`, `plan_payments=0`, `plan_amount`, monthly frequency params and `start_date` is approved (`response=1`, `100`, `responsetext=Subscription added`). The response has NO `subscription_id` field; the subscription ID is returned in `transactionid`. Confirmed with the Query API (`report_type=recurring`): the subscription exists with that ID, `plan_amount=10.00`, `until_canceled`, `month_frequency=1`, `next_charge_date` one month out. The client currently reports `subscriptionId: null` for this, so Task 7 must read the ID from `transactionId` (or the client should map it). The alternative form with `customer_vault_id` in place of `source_transaction_id` also works and returns the same shape (ID in `transactionid`).
