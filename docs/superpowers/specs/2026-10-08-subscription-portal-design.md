# Subscription portal: design

Date: 2026-10-08

## Purpose

After someone subscribes, they need somewhere to manage that subscription. Today an integrator on NMI has to build
that interface themselves. A subscription portal is a hosted page they can send a subscriber to instead: one API
call returns a private link, and the page behind it lets the subscriber see their plan, switch plans, change their
card, cancel, and see what they have paid.

The real audience is API integrators. The builder gets a portal editor so the idea can be shown and tried without
writing code.

Success looks like this: a subscription made on the test gateway by any means can be given a link, and from that
link a subscriber can switch plan, change card and cancel, with each change confirmed at the gateway.

## Decisions made with Matt

- **Access is a private link per subscription.** No login. Whoever holds the link can manage that subscription, the
  same trust model as receipt links.
- **Any subscription in the merchant's gateway account can get a link**, not only ones started on this app's
  checkout pages.
- **Plan switching is limited to plans the merchant names.** The portal lists the saved gateway plans a subscriber
  may move between. A switch takes effect from the next billing date. There is no proration.
- **A portal is its own object**, separate from a checkout. A checkout takes a payment. A portal manages one.

## What the gateway does (checked on the test account, 2026-10-08)

Read with `query.php`, changed with `transact.php`.

| Need | How | Result |
|---|---|---|
| One subscription | `report_type=recurring&subscription_id=` | Plan ID, name, amount, payments, frequency, next charge date, payments completed and attempted, card mask, expiry and BIN, name and email when they were sent at signup. An unknown ID returns an empty response. |
| The account's saved plans | `report_type=recurring_plans` | ID, name, amount, frequency, payments. |
| Switch plan | `recurring=update_subscription` with `plan_id` | Works. Amount and frequency change, next charge date stays. |
| Change card | `recurring=update_subscription` with `ccnumber` and `ccexp` | Works. The new card shows on the subscription at once. No charge is made and the card is not verified. |
| Past charges | A transaction query with `subscription_id=` (documented: "will return all transactions associated with this subscription", approved and declined) | Accepted, returns an empty list. See below. |
| Cancel | `recurring=delete_subscription` | Works. The subscription is deleted: afterwards the gateway returns nothing for that ID. There is no cancelled state and no undo. |

Limits found:

- **No status field.** Cancelled, finished and never-existed all look the same: nothing returned.
- **A subscription's price cannot be edited in place.** `update_subscription` with `plan_amount` and frequency
  fields answers "Subscription Updated" and changes nothing. Only a move to a saved plan works.
- **Billing history cannot be seen working on the test account yet.** NMI's Query API documents two ways to list
  a subscription's charges: `subscription_id=` on a transaction query, or the subscription ID passed as
  `transaction_id=`. Both are accepted and both return an empty list for all 17 test subscriptions, with and
  without a wide date range. That is consistent with the account: none of its 401 transactions has
  `source=recurring`, so no recurring charge has ever been recorded on it. Three test subscriptions are due to be
  charged on 11, 13 and 15 October 2026. If the test account runs recurring billing, the query can be confirmed
  against a real charge then.

## Objects

### Portal

Belongs to a workspace, like a checkout. Stored as a JSON config re-parsed through its schema on every read, so
settings added later fill in with defaults (the lesson from PR #8).

```
name            string
mode            "test" | "live"
actions         { switchPlan, changeCard, cancel, history }   booleans, all true by default
plans           string[]   saved gateway plan IDs a subscriber may switch between
content         { headline, description, returnUrl, returnLabel }
branding        the checkout's branding object, unchanged (color, font, theme, layout, corners, logo)
```

`switchPlan` with fewer than two usable plans shows nothing to switch to, and the builder says so.

### Link

One row per link.

```
id              public ID, for listing and revoking
token_hash      SHA-256 of the token. The token itself is never stored.
portal_id
subscription_id the gateway's subscription ID
created_at
expires_at      null for no expiry
revoked_at
ended           null, or what was saved when the subscriber cancelled here:
                { at, planName, amount, interval, paidThrough }
```

The token is 32 random bytes, URL-safe. The page address is `/m/<token>`.

A link is usable when it exists, is not revoked and has not expired. Anything else is answered identically
("This link no longer works") so that a guess learns nothing.

### Checkout change

The checkout config gains `"manage": { "portalId": string | null }`, null by default. It is only allowed on a
subscription checkout, and the portal must be in the same workspace and the same mode. When it is set and the
subscription was created, the pay handler makes a link with no expiry for it and the receipt page shows "Manage
your subscription". A portal that has since been deleted is treated as null.

## API

Merchant routes, guarded the same way as checkout routes:

- `GET /api/portals`, `POST /api/portals`, `GET|PUT|DELETE /api/portals/:id`
- `POST /api/portals/:id/links` with `{ subscriptionId, expiresIn? }` (seconds). Checks the subscription exists at
  the gateway, then returns `{ id, url, expiresAt }`. An unknown subscription is a `422`. This is the only time the
  token is shown.
- `GET /api/portals/:id/links`, `DELETE /api/portals/:id/links/:linkId` (revoke)
- `GET /api/plans?mode=` and `GET /api/subscriptions?mode=`: the account's saved plans, and its current
  subscriptions, for the builder's pickers.

Subscriber routes, keyed by token, rate limited like pay requests:

- `GET /api/manage/:token`: the portal's public settings and the subscription as it is now.
- `POST /api/manage/:token/plan` with `{ planId }`: refused unless `switchPlan` is on and the plan is in the
  portal's list.
- `POST /api/manage/:token/card` with `{ number, expMonth, expYear }`: refused unless `changeCard` is on. See
  "Changing the card".
- `POST /api/manage/:token/cancel`: refused unless `cancel` is on. Saves `ended` before answering.

Every subscriber action is checked on the server against the portal's switches. The page hiding a section is not
the control.

The subscription is read from the gateway on each load and after each change. Nothing about it is cached beyond
the request, apart from `ended`.

## The subscriber's page

Reuses the checkout's layouts, theme variables and typography. The summary panel shows the plan in place of an
amount to pay: plan name, price and interval, next payment date, and the return link.

Sections, each hidden when its action is off:

- **Your plan.** Name, price, interval, next payment date. "Change plan" opens the allowed plans as a list with the
  current one marked. Choosing one shows what will happen ("From 7 November you'll pay $100.00 every 3 months")
  and a Confirm button. Nothing changes until Confirm.
- **Payment method.** Brand, last four, expiry. "Update card" opens two fields in place: card number and expiry.
  Saving swaps the card. No charge is made. See "Changing the card".
- **Billing history.** The subscription's charges from the gateway (`subscription_id=` on a transaction query),
  newest first: date, amount, and Paid, Declined or Refunded. For a subscription started on one of this app's
  checkout pages, the first payment is added from this app's own record, with a link to its receipt, because that
  sale is made before the subscription exists and is not attached to it at the gateway. With nothing to list, it
  says "No payments to show yet". If only the history query fails, the rest of the page still loads and this
  section says it could not be loaded.
- **Cancel subscription.** A quiet link, then one confirmation that states the consequence: "You won't be charged
  again. Your plan runs until 7 November." After cancelling, the page shows that message and no actions.

Copy follows the project rule: no em dashes.

## Changing the card

Decided by Matt on 2026-10-08: the subscriber types the card number straight into this page. It is not ideal, and
it is accepted for now.

- Two plain inputs, card number and expiry (MM / YY), with the usual autofill hints. No security code is asked
  for: the gateway does not keep one on a subscription and this change makes no charge, so it would go unused.
- The page checks the number (length and check digit) and that the expiry is not in the past. The server checks
  the same again, then sends `ccnumber` and `ccexp` to the gateway.
- The number is held only for the length of that request. It is never written to the database, never logged, and
  never echoed back: the response carries only the brand, last four and expiry as the gateway then reports them.
  A test asserts that a card number in a request appears in neither the logs nor the database.
- Unlike the checkout page, where the Payment Component keeps card numbers away from this server, this puts the
  server in the path of raw card numbers. That is a PCI scope change and the reason this is a stopgap. The
  replacement is the Payment Component's token on the same gateway call, which is untested.

## States

| State | What the subscriber sees |
|---|---|
| Link unknown, expired or revoked | "This link no longer works. Contact the business you subscribed with." |
| Cancelled through this page | The saved `ended` message, with the plan and the date it runs to. |
| Subscription gone from the gateway, not cancelled here | "This subscription has ended." |
| Gateway unreachable | "We can't load your subscription right now." with a retry. |
| A change is refused | The gateway's reason beside that action. Nothing else changes. |
| Too many requests | The same message pay requests use. |

## In the builder

- The home page gets a second list, **Subscription portals**, with **New portal**.
- The portal editor mirrors the checkout editor: sections on the left, live preview on the right with a sample
  subscriber, autosave, Test and Live switch. Sections: **What subscribers can do** (four switches, and a plan
  picker fed by the account's saved plans), **Content**, **Branding** (the existing component).
- **Get link** takes a subscription ID, or one picked from the account's current subscriptions, and returns that
  subscriber's link with copy and open buttons.
- The **Developers** tab shows the create-link request in curl, JavaScript and Python.
- A subscription checkout's **After payment** section gains "Let subscribers manage their subscription" with a
  portal picker.

## Structure

New code sits beside its checkout counterpart and reuses what exists:

- `src/shared/portal.ts`: portal schema and public shape.
- `src/server/subscriptions.ts`: reading and changing subscriptions and plans at the gateway (parsing lives here,
  `gateway.ts` gains only the calls).
- `src/server/portalLinks.ts`: tokens, hashing, usability.
- `src/server/manage.ts`: the subscriber routes' handlers.
- `src/web/manage/`: the subscriber's page.
- `src/web/merchant/portal/`: the portal editor.

Branding controls, layouts, the Developers panel pieces and rate limiting are reused,
not copied.

## Testing

- Unit: portal schema and defaults, link tokens (hashing, expiry, revoking, identical answers for unusable links),
  parsing of the recurring and plan reports.
- API against a fake gateway: every action, every state in the table, every switch being enforced on the server,
  a plan outside the portal's list being refused.
- Browser, test gateway: subscribe through a checkout, follow the receipt's manage link, switch plan, change card
  by typing a test card number, cancel, and confirm each at the gateway. Then a link made by API for a
  subscription created outside the app.

## Out of scope

- A login or emailed sign-in code.
- Proration, immediate plan changes, pausing, and resubscribing after a cancel.
- Notifying the integrator of changes. They can read the subscription from the gateway. Webhooks are a later step.
- API tokens. As with checkouts, integrator calls work from the builder but not from an outside server yet.
- Tokenized card entry on the portal (see "Changing the card").

## Open questions

1. Does the documented `subscription_id=` transaction query return a subscription's charges in practice? It could
   not be seen on the test account, which has no recurring charges yet. The build follows the documentation and
   is tested against a fake gateway using the documented response. It is checked against a real charge on or
   after 11 October 2026.
