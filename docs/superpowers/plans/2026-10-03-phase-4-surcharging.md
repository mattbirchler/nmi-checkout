# Phase 4: Surcharging Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a live checkout with surcharging switched on, the page shows the correct credit card surcharge for the card being entered (and none for debit), the server re-checks it before charging, and the builder shows the account's surcharge rate.

**Architecture:** A small server client for NMI's v4 API reads the account's surcharge configuration and runs eligibility checks. The checkout page gets its per-card quote from Collect.js (`lookUpCallback`) for new cards and from a server route for saved cards. At payment the server runs its own eligibility check and charges only if its figure equals the one the customer saw; otherwise it returns the corrected figure and charges nothing.

**Tech Stack:** As earlier phases. No new dependencies. NMI v4 API at `https://secure.nmi.com/api/v4`.

**Spec:** `docs/superpowers/specs/2026-10-03-nmi-checkout-design.md` (section "Surcharging"). API references: `docs/surcharging-with-collectjs.md`, `docs/get-merchant-surcharge-config.md`, `docs/surcharge-eligibility-check.md`.

## Global Constraints

- **NEVER submit a sale on the live gateway.** Not from tests, scripts, the browser or a subagent. Live keys may be used only for the two read-only v4 calls (`GET /customer_fees/config`, `POST /surcharge/eligibility`) and for Collect.js card lookups in the browser, which do not charge. Any browser script that opens a live checkout must first install a route that aborts every request to `**/api/checkouts/*/pay`, and must never click the pay button.
- Surcharging applies only when all three hold: the checkout's mode is `live`, `surcharge.enabled` is true, and the account configuration reports surcharging enabled. On test checkouts and subscription checkouts it never applies and the page shows nothing about it.
- A surcharge check never blocks a sale. An error, a timeout or an unrecognized `applied_cap` means a surcharge of zero.
- The surcharge amount is the quoted `max_amount` rounded DOWN to the cent. Never round up.
- The customer is never charged a total they did not see. If the server's surcharge differs from the displayed one, nothing is charged and the page asks the customer to confirm the new total.
- The displayed rate for a card is always the quoted one, never the account's configured rate.
- v4 authentication is the header `Authorization: <the V4 key value from .env, sent as is>`. The key never reaches the browser.
- All earlier constraints hold: integer cents, no secrets or vault IDs to the browser, scoped CSS, commit after every task on `checkout-concept` with the session trailer line, never merge, never print `.env` values, no em dashes in user-facing text.

## Review Focus

1. Floating point: `max_amount` values such as `0.57`, `0.29`, `1.15` and `9.96` must convert to exactly 57, 29, 115 and 996 cents, and a value such as `0.625` must become 62, not 63. (Task 1 tests.)
2. A customer who swaps a credit card for a debit card, or changes ZIP or amount after the quote, must see the surcharge line and total update, and must never be charged the stale figure. (Task 3 state tests, Task 2 mismatch tests.)
3. The eligibility API being slow or down at payment time must result in a sale with no surcharge (after the customer is shown the new total), never a failed or stuck payment. (Task 2 tests.)
4. A browser that sends a surcharge of zero with a credit BIN, or a BIN that does not match the card, must not get a sale at a total the server did not compute. (Task 2 tests; BIN spoofing itself is a documented limit.)
5. Turning surcharging on in the builder must never leave a checkout that cannot be saved (billing address requirement, mode, subscription), and the reason must be visible. (Task 4.)

---

### Task 1: Surcharge client, account route and schema rule

**Files:**
- Create: `src/server/surcharge.ts`, `tests/surcharge.test.ts`, `scripts/probe-surcharge.ts`
- Modify: `src/server/app.ts`, `src/server/index.ts`, `tests/helpers.ts`, `tests/api.test.ts`, `src/shared/config.ts`, `tests/config.test.ts`, `src/shared/public.ts`, `docs/gateway-notes.md`

**Interfaces:**
- Produces:
  - `toCentsFloor(amount: number): number` (dollars to cents, rounded down, robust to binary float error: `Math.floor(amount * 100 + 1e-6)`)
  - `type AccountSurcharge = { enabled: boolean; percent: number | null; displayPercent: string }` (`percent` null means a variable plan; `displayPercent` is `"3.00"` in that case, otherwise the value with two decimals)
  - `type SurchargeQuote = { allowed: boolean; amount: number; percent: number | null; reason: string; requestId: string | null }` (`amount` in cents, zero when not allowed)
  - `createSurchargeClient(fetchImpl?: typeof fetch)` with `getAccount(v4Key: string): Promise<AccountSurcharge | null>` and `quote(v4Key: string, input: { amount: number; bin: string; address: { street: string; city: string; state: string; zip: string } }): Promise<SurchargeQuote>`. Neither throws. `getAccount` returns null on any failure. `quote` returns `{ allowed: false, amount: 0, percent: null, reason: "unavailable", requestId: null }` on any failure, timeout (8 seconds) or malformed response, and `allowed: false` with the given reason when `applied_cap` is not one of `legal_cap`, `card_brand_cap`, `merchant_cap`, `cost_of_acceptance`.
  - `Deps` gains `surcharge: SurchargeClient`; `tests/helpers.ts` gains `stubSurcharge(overrides?)`
  - `GET /api/account/surcharge?mode=test|live` → `{ available: boolean; enabled: boolean; displayPercent: string | null }` (`available` false when keys for that mode are missing or the lookup failed)
  - `PublicCheckout` gains `surcharge: { displayPercent: string } | null`, non-null only when surcharging applies (live, enabled, account enabled)
  - Schema rule: `surcharge.enabled` requires `fields.billingAddress === "required"`, with the message "Surcharging needs a required billing address" on path `fields.billingAddress`

Request shapes (from the API docs): the eligibility request body is `{ amount: <dollars as a number>, currency: "USD", card_number: <bin>, entry_mode: "keyed", recurring: "no", transaction_address: { street, city, state, zip } }`. The response has `surcharge.allowed`, `surcharge.max_percent`, `surcharge.max_amount`, `applied_cap`, `request_id`. The configuration response has `surcharge.enabled` and `surcharge.value` (a string such as `"3.00"`, or null).

- [ ] **Step 1: Client (TDD with a stub `fetch`)**

Tests: `toCentsFloor` for 0.57, 0.29, 1.15, 9.96, 0.625, 0, 12; `getAccount` parses enabled with value `"3.00"`, a null value (`percent` null, `displayPercent` `"3.00"`), disabled, a 401 and a network error (null); `quote` sends the documented body and the `Authorization` header, converts cents to dollars in the request (`2500` → `25`), parses an allowed response (0.62 → 62 cents, percent 2.49, reason `merchant_cap`), a `non_credit_card` rejection, an unrecognized `applied_cap` (not allowed), a 422, invalid JSON and a timeout; a BIN that is not 6 to 8 digits is rejected without a request.

- [ ] **Step 2: Routes, public view and schema rule (TDD)**

Tests: the account route for test and live with stub keys and a stubbed client, including the missing-keys case and that no key string appears in the response; `/public` includes `surcharge` only when all three conditions hold; the schema rule accepts live + enabled + billing required and rejects billing optional or off.

- [ ] **Step 3: Read-only probe**

`scripts/probe-surcharge.ts` calls `getAccount` and one `quote` (BIN `45463411`, $25.00, a San Francisco address; and BIN `45397850`, a debit test BIN) with the LIVE v4 key and prints the results, then does the same with the TEST v4 key. These calls are read-only and create nothing. Run it once and record what each account returns in a "Surcharging" section of `docs/gateway-notes.md` (no keys). Do not run any sale.

- [ ] **Step 4: Verify and commit**

Run: `bun test && bun run typecheck`

```bash
git add -A && git commit -m "Add surcharge client, account route and schema rule"
```

---

### Task 2: Server re-check at payment, saved card quotes and the receipt line

**Files:**
- Modify: `src/shared/submission.ts`, `src/server/pay.ts`, `src/server/app.ts`, `src/server/db.ts`, `src/shared/public.ts`, `tests/pay.test.ts`, `tests/db.test.ts`, `tests/api.test.ts`, `tests/submission.test.ts`

**Interfaces:**
- Consumes: Task 1's client and types
- Produces:
  - Pay body gains `surcharge: number` (cents the page displayed, default 0, integer, 0 to 99,999,999) and `bin: string | undefined` (6 to 8 digits)
  - `PayResponse` gains `{ status: "surcharge_changed"; surcharge: number; percent: number | null; total: number; message: string }` (HTTP 409)
  - `POST /api/checkouts/:id/surcharge-quote` with body `{ billing: { address1, city, state, zip }, customAmount?: number }` → `{ surcharge: number; percent: number | null; reason: string }` for the checkout's saved card (zero and reason `"unavailable"` when there is no saved card, no BIN, or surcharging does not apply)
  - Payment rows store `surcharge` (cents) and `surchargeRequestId`; the receipt snapshot includes `surcharge` and `surchargePercent`

- [ ] **Step 1: Pay flow (TDD, stub gateway and stub surcharge client)**

When surcharging applies to the checkout, `handlePay` (after validation and before inserting the payment row):
1. Determines the BIN: the body's `bin` for a token payment, the vault record's BIN for a saved card. No BIN means a surcharge of zero.
2. Calls `quote` with the base total, the BIN and the billing address (`address1` as `street`).
3. Compares the quoted amount with the body's `surcharge`. If they differ, returns 409 `surcharge_changed` with the server's figure, the new total and the message "The total changed. Review it and confirm your payment." No payment row is created and the gateway is not called, so the same attempt can be resubmitted.
4. If they match, charges `base + surcharge`, sends `surcharge` (as `x.xx`) to the gateway alongside `amount`, and stores the surcharge, percent and `request_id` on the payment row and in the receipt snapshot.

When surcharging does not apply, a non-zero `surcharge` in the body is ignored and the base amount is charged.

Tests: a matching credit quote charges base plus surcharge with the `surcharge` gateway field; a debit quote with displayed zero charges the base with no `surcharge` field; a mismatch in either direction returns 409 with the server figure and makes no gateway call and no row, and resubmitting the same attempt with the corrected figure succeeds; the quote client failing yields a server surcharge of zero (so a displayed non-zero figure gets a 409 and a displayed zero is charged at base); a test-mode checkout and a subscription checkout ignore the body's surcharge; a saved card uses the vault BIN and ignores a `bin` in the body; the pay response and the receipt never contain the eligibility `request_id`; the replay of a paid attempt returns the same receipt.

- [ ] **Step 2: Saved card quote route and receipt (TDD)**

Tests for the quote route: returns the stubbed quote for a live, enabled checkout with a saved card; zero for a test checkout; zero when the vault has no BIN; validates the address. Receipt: `surcharge` and `surchargePercent` appear in the snapshot and the `amount` equals base plus surcharge.

- [ ] **Step 3: Verify and commit**

Run: `bun test && bun run typecheck`. No real gateway sale is made in this task.

```bash
git add -A && git commit -m "Re-check surcharges at payment and add saved card quotes"
```

---

### Task 3: Surcharge on the checkout page and receipt

**Files:**
- Create: `src/web/checkout/surchargeState.ts`, `tests/surchargeState.test.ts`, `src/web/checkout/SurchargeNotice.tsx`
- Modify: `src/web/checkout/useCardFields.ts`, `src/web/checkout/CheckoutPage.tsx`, `src/web/checkout/Summary.tsx`, `src/web/checkout/PaymentSection.tsx`, `src/web/checkout/PayButton.tsx`, `src/web/checkout/payOutcome.ts`, `tests/payOutcome.test.ts`, `src/web/checkout/formState.ts`, `src/web/checkout/api.ts`, `src/web/checkout/ReceiptPage.tsx`, `src/web/styles/checkout.css`, `src/web/styles/receipt.css`

**Interfaces:**
- Consumes: `PublicCheckout.surcharge`, the pay body's `surcharge` and `bin`, the `surcharge_changed` response, the saved card quote route
- Produces:
  - `type CardSurcharge = { allowed: boolean; max_percent: number | null; max_amount: number | null; applied_cap?: string }` (the block Collect.js returns on `card.surcharge`)
  - `surchargeFromCard(card: { surcharge?: CardSurcharge } | null | undefined): { amount: number; percent: number | null; note: "none" | "not_credit" }` (amount in cents, floor; `not_credit` only when `applied_cap` is `non_credit_card`; an absent block, `allowed: false`, a null `max_amount` or an unrecognized cap all give amount 0)
  - `useCardFields` gains options `surcharge?: { price: string; state: string; zip: string }` and returns `lookup: { surcharge?: CardSurcharge; type?: string; bin?: string } | null` (the latest `lookUpCallback` card), and `tokenize()` resolves with `{ token, card: { brand, last4, bin }, surcharge?: CardSurcharge }` taken from the tokenization callback
  - `payOutcome` handles `surcharge_changed` as `{ kind: "confirm", surcharge, percent, total, banner }` (keeps the attempt id, form returns to ready)

- [ ] **Step 1: `surchargeFromCard` and `payOutcome` (TDD)**

Tests for every branch listed above, the float cases from Review Focus 1, and a `surcharge_changed` response with missing or non-numeric fields being treated as blocked.

- [ ] **Step 2: Collect.js integration**

When `checkout.surcharge` is non-null and a new card is being entered:
- `configure()` receives `price` (the base total as `"25.00"`), `currency: "USD"`, and `state` and `zip` from the billing address (empty strings until entered), plus a `lookUpCallback` that stores the returned card object.
- When the base total, billing state or billing ZIP changes after configuration, call `CollectJS.updateSurchargeInputs({ amount, currency: "USD", state, zip })`, debounced by 300ms for typed input. Never call `configure()` again.
- The figure sent to the server comes from the tokenization callback's `card.surcharge`, not the earlier lookup. If the two differ, update the display and stop before submitting, with the banner "The total changed. Review it and confirm your payment."
- The card brand mark beside the card number uses the lookup's `type` when present.

- [ ] **Step 3: Display**

- Before a card is entered (and whenever the surcharge is zero for a reason other than a debit card), a quiet disclosure sits under the summary: "A surcharge of up to {displayPercent}% applies to credit cards. Debit cards are not surcharged."
- When a surcharge applies: a summary row "Credit card surcharge ({percent}%)" with the amount, between the existing rows and the total; the total and the pay button show base plus surcharge. The row and totals animate in and out using the existing count animation.
- When the card is debit or prepaid (`not_credit`): no row, and a small note under the card number "No surcharge on this card".
- Saved card: on load, and when the billing state, ZIP or amount changes, call the quote route and display its result the same way. While a quote is loading, the pay button is disabled with its normal label (no surcharge flicker).
- On `confirm` from `payOutcome`: show the new surcharge and total, the banner, and return the form to ready so the customer can press pay again with the same attempt id and the new figure.
- In `preview` mode, show the disclosure only.

- [ ] **Step 4: Receipt**

When the snapshot has a non-zero surcharge, the receipt shows a row "Credit card surcharge ({percent}%)" above the total.

- [ ] **Step 5: Verify in the browser WITHOUT paying, then commit**

Create a live checkout with surcharging on (billing address required). Before opening it, install the Playwright route that aborts `**/api/checkouts/*/pay`. Never click the pay button on it.
- Disclosure visible before a card is entered.
- Fill a billing address with a state and ZIP, type a credit card number built from the test BIN `45463411` (complete it to 16 digits with a valid check digit; it is not a real card): the surcharge row appears and the total and pay button update. Record the percent shown and confirm it matches the quote, not necessarily the account rate.
- Replace it with a debit number built from BIN `45397850`: the row disappears and "No surcharge on this card" shows.
- Change the ZIP and state to a state where surcharging is prohibited (Connecticut, `06103`) with the credit number: the row disappears.
- Change the amount on a live custom-amount checkout with the credit number entered: the surcharge re-quotes without clearing the card.
- If the test BINs do not produce a quote through Collect.js on the live account, record exactly what Collect.js returned and report it; do not substitute a real card number.
- On a test checkout, pay normally with the test card and confirm nothing about surcharges appears anywhere and the receipt has no surcharge row.
- The `confirm` flow: on a TEST checkout, intercept the pay request and return a 409 `surcharge_changed` body, and confirm the banner, the updated total and that pressing pay again sends the same attempt id with the new figure (let that second request through to the real test server only if the checkout is test mode).

Run: `bun test && bun run typecheck`

```bash
git add -A && git commit -m "Show per-card surcharges on the checkout page and receipt"
```

---

### Task 4: Surcharging in the builder, README and final check

**Files:**
- Modify: `src/web/merchant/editor/PaymentSection.tsx`, `src/web/merchant/editor/FieldsSection.tsx`, `src/web/merchant/useCheckoutEditor.ts`, `src/web/merchant/api.ts`, `src/web/merchant/Preview.tsx`, `src/web/merchant/HomePage.tsx`, `src/web/styles/merchant.css`, `README.md`
- Create: `src/web/merchant/surchargeToggle.ts`, `tests/surchargeToggle.test.ts`

**Interfaces:**
- Consumes: `GET /api/account/surcharge`, the schema rule from Task 1
- Produces: `surchargeToggleState(config, account: { available: boolean; enabled: boolean; displayPercent: string | null } | null): { canEnable: boolean; note: string }` and `applySurcharge(draft: CheckoutConfig, on: boolean): void` (turning on sets `surcharge.enabled` true and `fields.billingAddress` to `"required"`; turning off only clears the flag)

- [ ] **Step 1: Toggle logic (TDD)**

`surchargeToggleState` notes, in priority order: test mode → "Requires a live account with Surcharge Plus or Premium"; subscription → "Not available for subscriptions yet"; account lookup unavailable → "Couldn't read this account's surcharge settings"; account not enabled → "This account isn't enrolled in Surcharge Plus or Premium"; otherwise `canEnable` true with "Up to {displayPercent}% on credit cards. The exact amount is checked for each card." Test each, and `applySurcharge` both ways.

Switching a checkout to test mode or to a subscription while surcharging is on must turn it off automatically (the schema would otherwise reject the save); the editor shows a brief note "Surcharging was turned off" near the toggle. Test this as a pure function over the draft.

- [ ] **Step 2: Interface**

- "Payment options" shows the toggle with the note from `surchargeToggleState`, loading the account's surcharge settings for the checkout's mode.
- While surcharging is on, the "Billing address" row in "What you collect" is locked to Required with the note "Required for surcharging, which depends on the customer's location."
- The preview shows the disclosure line when surcharging is on (pass `surcharge: { displayPercent }` in the preview's `PublicCheckout`).
- Checkout cards on the list page show a small "Surcharge" tag when it is on.

- [ ] **Step 3: Final check and README**

In the browser, with the Playwright pay-abort route installed for anything live: create a checkout in the builder, switch it to Live, turn surcharging on (billing address locks), get the link, open it and repeat the credit and debit card check from Task 3 without paying. Switch the checkout back to Test and confirm surcharging turned itself off and the toggle note changed.

README: add "Surcharging" to "What works" with how to see it (live checkout, toggle on, type a credit card number, do not pay unless you intend a real charge), and list the known limits from the spec (BIN reported by the browser, `surcharge_is_taxable` ignored, not on subscriptions or test).

Run: `bun test && bun run typecheck`

```bash
git add -A && git commit -m "Enable surcharging in the builder and document it"
```

---

## Spec coverage for this phase

| Spec item | Task |
|---|---|
| Account configuration lookup, null value shown as 3.00% | 1, 4 |
| Toggle disabled on test and on subscriptions with the stated notes | 4 |
| Enabling surcharge forces billing state and ZIP to required | 1, 4 |
| Disclosure before a card is entered | 3 |
| Per-card quote from Collect.js, displayed rate is the quoted one | 3 |
| Line removed with a note for non-credit cards, nothing shown for other reasons | 3 |
| Re-quote on amount, state or ZIP change without clearing the card | 3 |
| Final figure read from the tokenization callback | 3 |
| Saved card quoted by the server from the vault BIN | 2, 3 |
| Server re-check, round down, match or re-confirm | 1, 2 |
| Surcharge portion sent in the gateway's `surcharge` field | 2 |
| `request_id` stored with the payment | 2 |
| A surcharge check never blocks a sale | 1, 2 |
| Receipt shows the surcharge | 2, 3 |
