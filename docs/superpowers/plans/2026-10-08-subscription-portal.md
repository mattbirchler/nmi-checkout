# Subscription Portal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A hosted page where a subscriber manages one gateway subscription (see plan, switch plan, change card, cancel, see payments), reached by a private link that an integrator gets from one API call, with a portal editor in the builder.

**Architecture:** A `portal` is a workspace-owned settings object (branding, allowed actions, switchable plans), stored and re-parsed like a checkout. A `link` ties a hashed random token to one portal and one gateway subscription. The subscriber's page at `/m/<token>` reads the subscription from the gateway on every load and sends changes straight to it. Nothing about a subscription is stored here except what was true when it was cancelled through the page.

**Tech Stack:** Bun 1.4 (`Bun.serve` routes, `bun:sqlite`, `bun test`), React 19, zod 3, plain CSS. Gateway: classic `query.php` and `transact.php` on `secure.nmi.com`.

**Spec:** `docs/superpowers/specs/2026-10-08-subscription-portal-design.md`

## Global Constraints

- No em dashes in any user-facing text (UI copy, messages, README).
- Never read, print, log or commit `.env`. Run anything needing keys with `bun --env-file=.env`.
- Never run a sale on LIVE keys. All browser checks use the test account.
- A card number is held only for the length of one request: never written to the database, never logged, never echoed back.
- Every subscriber action is checked on the server against the portal's switches. Hiding a section on the page is not the control.
- A link that is unknown, expired or revoked gets one identical answer: `404 { "error": "This link no longer works" }`.
- Stored portals are re-parsed through their schema on every read, so settings added later fill in with defaults.
- Error logs carry an error's name only, never its message (it can carry the security key).
- Match the surrounding code: prose comments that say why, `:where(.merchant)` / `:where(.checkout)` scoped CSS, zod messages written for a person.
- Commit after each task. End each commit message with `Claude-Session: https://claude.ai/code/session_015QDWav5JCoqLSCRtmUUD95`.
- Checks before each commit: `bun run typecheck` and `bun test` both clean.

## One change from the spec

The spec says a link's token is never stored. A subscription checkout's receipt page has to show its "Manage your subscription" link every time the receipt is opened, so for links made by a checkout the token is also kept **sealed** with the server's secret box (the same AES-GCM box that seals workspace keys, whose secret lives outside the database). Links made through the API keep only the hash, as specified.

## Review Focus

1. **A subscription ID from another merchant's account or a made-up one** when creating a link: the gateway returns nothing, and the API answers `422`, not a link to a dead page. (Task 4)
2. **A card number with spaces or dashes, or a two-digit vs four-digit year**: accepted and normalized, not rejected as invalid. (Task 1)
3. **The subscription is cancelled or finished somewhere else while the page is open**: the next action answers "This subscription has ended" and changes nothing. (Task 5)
4. **A portal is deleted while links to it exist**: those links stop working with the standard answer. They do not crash. (Task 5)
5. **The history query fails while the subscription query works**: the page loads with history marked unavailable. (Task 5)

---

## File structure

| File | Responsibility |
|---|---|
| `src/shared/portal.ts` (new) | Portal schema, `Plan`, `Subscription`, `Charge`, `PublicPortal` types, `describeEvery` |
| `src/shared/card.ts` (new) | `checkCard`: Luhn, length, expiry. Used by page and server |
| `src/shared/config.ts` | Export `text`, `optionalLink`, `branding`. Add `manage.portalId` |
| `src/server/subscriptions.ts` (new) | Pure parsers for the recurring, plans and transaction reports |
| `src/server/gateway.ts` | `getSubscription`, `listSubscriptions`, `listPlans`, `listCharges` |
| `src/server/db.ts` | `portals` and `portal_links` tables and their accessors |
| `src/server/portalLinks.ts` (new) | Token minting, hashing, usability |
| `src/server/manage.ts` (new) | The subscriber routes' handlers |
| `src/server/app.ts` | Portal, link, plan and subscription routes. Mount the manage routes |
| `src/server/pay.ts` | Make a link when a subscription checkout names a portal |
| `src/web/manage/` (new) | `ManagePage.tsx`, `api.ts`, `PlanSection.tsx`, `CardSection.tsx`, `HistorySection.tsx`, `CancelSection.tsx` |
| `src/web/styles/manage.css` (new) | Styles for the subscriber's page |
| `src/web/merchant/portal/` (new) | `PortalPage.tsx`, `usePortalEditor.ts`, `ActionsSection.tsx`, `PortalContentSection.tsx`, `PortalLinkDialog.tsx`, `PortalDevelopers.tsx` |
| `src/web/merchant/HomePage.tsx`, `api.ts`, `Preview.tsx`, `editor/BrandingSection.tsx`, `editor/AfterSection.tsx` | Portal list, API client, a frame usable by either page, a structural editor type, the portal picker |
| `src/web/App.tsx` | Routes `/m/:token` and `/portal/:id` |

---

### Task 1: Portal settings, shared types and the card check

**Files:**
- Create: `src/shared/portal.ts`, `src/shared/card.ts`
- Modify: `src/shared/config.ts` (add `export` to `text`, `optionalLink`, `branding`)
- Test: `tests/portal.test.ts`, `tests/card.test.ts`

**Interfaces:**
- Produces: `portalConfigSchema`, `parsePortal(input) → { ok: true; config: PortalConfig } | { ok: false; errors: FieldError[] }`, types `PortalConfig`, `Plan`, `Subscription`, `Charge`, `Ended`, `PublicPortal`, `describeEvery(plan)`, `checkCard(input, now) → { ok: true; ccnumber: string; ccexp: string } | { ok: false; errors: FieldError[] }`.

- [ ] **Step 1: Write the failing tests**

`tests/portal.test.ts`:

```ts
import { test, expect } from "bun:test";
import { describeEvery, parsePortal } from "../src/shared/portal";

test("a portal needs only a name: every action is on, no plans, test mode", () => {
  const r = parsePortal({ name: "Members" });
  if (!r.ok) throw new Error("expected ok");
  expect(r.config.mode).toBe("test");
  expect(r.config.actions).toEqual({ switchPlan: true, changeCard: true, cancel: true, history: true });
  expect(r.config.plans).toEqual([]);
  expect(r.config.branding.layout).toBe("split");
  expect(r.config.content.returnUrl).toBeNull();
});

test("a return link must be a web address, and an empty one is none", () => {
  expect(parsePortal({ name: "M", content: { returnUrl: "" } })).toMatchObject({ ok: true, config: { content: { returnUrl: null } } });
  const bad = parsePortal({ name: "M", content: { returnUrl: "javascript:alert(1)" } });
  expect(bad.ok).toBe(false);
});

test("plans are trimmed, and the same plan twice is refused", () => {
  expect(parsePortal({ name: "M", plans: [" gold ", "silver"] })).toMatchObject({ ok: true, config: { plans: ["gold", "silver"] } });
  const twice = parsePortal({ name: "M", plans: ["gold", "gold"] });
  expect(twice.ok ? [] : twice.errors.map((e) => e.field)).toEqual(["plans.1"]);
});

test("a plan's interval reads as a person would say it", () => {
  const plan = { id: "p", name: "P", amount: 1000, payments: null };
  expect(describeEvery({ ...plan, every: { unit: "month", count: 1 } })).toBe("every month");
  expect(describeEvery({ ...plan, every: { unit: "month", count: 3 } })).toBe("every 3 months");
  expect(describeEvery({ ...plan, every: { unit: "month", count: 12 } })).toBe("every year");
  expect(describeEvery({ ...plan, every: { unit: "day", count: 7 } })).toBe("every week");
  expect(describeEvery({ ...plan, every: { unit: "day", count: 30 } })).toBe("every 30 days");
});
```

`tests/card.test.ts`:

```ts
import { test, expect } from "bun:test";
import { checkCard } from "../src/shared/card";

const now = new Date("2026-10-08T12:00:00Z");

test("a good card comes back as the gateway wants it", () => {
  expect(checkCard({ number: "4111 1111 1111 1111", expMonth: "10", expYear: "29" }, now))
    .toEqual({ ok: true, ccnumber: "4111111111111111", ccexp: "1029" });
  expect(checkCard({ number: "5431-1111-1111-1111", expMonth: "3", expYear: "2030" }, now))
    .toEqual({ ok: true, ccnumber: "5431111111111111", ccexp: "0330" });
});

test("a number that fails its check digit, is too short, or is not digits is refused", () => {
  for (const number of ["4111111111111112", "41111111", "4111 1111 1111 111x", ""]) {
    const r = checkCard({ number, expMonth: "10", expYear: "29" }, now);
    expect(r.ok ? [] : r.errors.map((e) => e.field)).toEqual(["number"]);
  }
});

test("this month is still good and last month is expired", () => {
  expect(checkCard({ number: "4111111111111111", expMonth: "10", expYear: "26" }, now).ok).toBe(true);
  const r = checkCard({ number: "4111111111111111", expMonth: "09", expYear: "26" }, now);
  expect(r.ok ? "" : r.errors[0]!.message).toBe("This card has expired");
  const month = checkCard({ number: "4111111111111111", expMonth: "13", expYear: "29" }, now);
  expect(month.ok ? "" : month.errors[0]!.field).toBe("exp");
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `bun test tests/portal.test.ts tests/card.test.ts`
Expected: FAIL, cannot find module `../src/shared/portal`.

- [ ] **Step 3: Export the pieces the portal reuses**

In `src/shared/config.ts` change `const text =` to `export const text =`, `const optionalLink =` to `export const optionalLink =`, and `const branding =` to `export const branding =`.

- [ ] **Step 4: Write `src/shared/card.ts`**

```ts
import type { FieldError } from "./config";

/** The check digit every card number carries. */
function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

export type CardInput = { number: string; expMonth: string; expYear: string };

/**
  A typed card number and expiry, checked and put in the form the gateway takes (`ccexp` is MMYY). The page runs
  this before sending and the server runs it again. Spaces and dashes in the number are how people type it.
*/
export function checkCard(input: CardInput, now: Date):
  | { ok: true; ccnumber: string; ccexp: string } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const ccnumber = String(input.number ?? "").replace(/[\s-]/g, "");
  if (!/^\d{13,19}$/.test(ccnumber) || !luhn(ccnumber)) errors.push({ field: "number", message: "Enter a valid card number" });

  const month = Number(String(input.expMonth ?? "").trim());
  const rawYear = String(input.expYear ?? "").trim();
  const year = /^\d{2}$/.test(rawYear) ? 2000 + Number(rawYear) : /^\d{4}$/.test(rawYear) ? Number(rawYear) : NaN;
  if (!Number.isInteger(month) || month < 1 || month > 12 || Number.isNaN(year))
    errors.push({ field: "exp", message: "Enter the expiry as MM / YY" });
  else if (year < now.getUTCFullYear() || (year === now.getUTCFullYear() && month < now.getUTCMonth() + 1))
    errors.push({ field: "exp", message: "This card has expired" });

  if (errors.length) return { ok: false, errors };
  return { ok: true, ccnumber, ccexp: `${String(month).padStart(2, "0")}${String(year % 100).padStart(2, "0")}` };
}
```

- [ ] **Step 5: Write `src/shared/portal.ts`**

```ts
import { z } from "zod";
import { branding, optionalLink, text, type FieldError } from "./config";

/**
  A subscription portal: the page a subscriber manages their subscription on. These are the settings every
  subscriber of the portal shares. Which subscription a visitor sees is decided by the link they hold.
*/
export const portalConfigSchema = z.object({
  name: text(80).min(1, "Enter a name"),
  mode: z.enum(["test", "live"]).default("test"),
  /** What a subscriber may do. The server refuses an action that is off, whatever the page shows. */
  actions: z.object({
    switchPlan: z.boolean().default(true), changeCard: z.boolean().default(true),
    cancel: z.boolean().default(true), history: z.boolean().default(true),
  }).default({}),
  /** The gateway's saved plans a subscriber may move between, by plan ID. */
  plans: z.array(z.string().trim().min(1, "Enter a plan ID").max(64)).max(12, "You can offer up to 12 plans").default([]),
  content: z.object({
    headline: text(80).default(""),
    description: text(300).default(""),
    /** A way back to the merchant's own site, and what the link says. */
    returnUrl: optionalLink,
    returnLabel: text(40).default(""),
  }).default({}),
  branding,
}).superRefine((c, ctx) => {
  const seen = new Set<string>();
  c.plans.forEach((id, i) => {
    if (seen.has(id)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["plans", i], message: "This plan is already listed" });
    seen.add(id);
  });
});
export type PortalConfig = z.infer<typeof portalConfigSchema>;

export function parsePortal(input: unknown): { ok: true; config: PortalConfig } | { ok: false; errors: FieldError[] } {
  const r = portalConfigSchema.safeParse(input);
  if (r.success) return { ok: true, config: r.data };
  return { ok: false, errors: r.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })) };
}

/** A gateway plan. `amount` is in cents. `payments` is how many it takes in all, or null for until cancelled. */
export type Plan = { id: string; name: string; amount: number; every: { unit: "day" | "month"; count: number }; payments: number | null };
/** A subscription as the gateway reports it. `nextChargeDate` is YYYY-MM-DD. `card.exp` is MMYY. */
export type Subscription = {
  id: string; plan: Plan; nextChargeDate: string | null; completedPayments: number;
  card: { brand: string | null; last4: string | null; exp: string | null };
  email: string | null;
};
/** One past payment. `date` is an ISO timestamp. `receiptUrl` is set for a payment this app took itself. */
export type Charge = { id: string; date: string; amount: number; status: "paid" | "declined" | "refunded"; receiptUrl: string | null };
/** What was true when the subscriber cancelled here, kept because the gateway then forgets the subscription. */
export type Ended = { at: string; planName: string; amount: number; every: Plan["every"]; paidThrough: string | null };

type Shell = Pick<PortalConfig, "name" | "mode" | "actions" | "content" | "branding">;
/** What the subscriber's page is given. `history` is null when it could not be loaded. */
export type PublicPortal = Shell & (
  | { state: "active"; subscription: Subscription; plans: Plan[]; history: Charge[] | null }
  | { state: "ended"; ended: Ended | null }
);

export function describeEvery(plan: Pick<Plan, "every">): string {
  const { unit, count } = plan.every;
  if (unit === "month" && count === 1) return "every month";
  if (unit === "month" && count === 12) return "every year";
  if (unit === "day" && count === 7) return "every week";
  return `every ${count} ${unit}s`;
}
```

- [ ] **Step 6: Run the tests and the type check**

Run: `bun test tests/portal.test.ts tests/card.test.ts && bun run typecheck`
Expected: PASS, and `tsc` prints nothing.

- [ ] **Step 7: Commit**

```bash
git add src/shared tests/portal.test.ts tests/card.test.ts
git commit -m "Add portal settings, subscription types and the card check"
```

---

### Task 2: Reading subscriptions, plans and charges from the gateway

**Files:**
- Create: `src/server/subscriptions.ts`
- Modify: `src/server/gateway.ts` (four methods inside `createGateway`'s returned object), `tests/helpers.ts` (stub)
- Test: `tests/subscriptions.test.ts`

**Interfaces:**
- Consumes: `Plan`, `Subscription`, `Charge` from Task 1.
- Produces: `parseSubscriptions(xml) → Subscription[]`, `parsePlans(xml) → Plan[]`, `parseCharges(xml) → Charge[]` (newest first, `receiptUrl: null`), `brandOf(mask) → string | null`. On `Gateway`: `getSubscription(key, id) → Promise<Subscription | null>`, `listSubscriptions(key) → Promise<Subscription[]>`, `listPlans(key) → Promise<Plan[]>`, `listCharges(key, id) → Promise<Charge[]>`. All four throw `GatewayUnreachable` when the gateway cannot be asked or answers with `<error_response>`. In `tests/helpers.ts`, `stubGateway()` gains `subscriptions: Subscription[]`, `plans: Plan[]`, `charges: Record<string, Charge[]>`, `subscriptionsDown: boolean`, `chargesDown: boolean`.

- [ ] **Step 1: Write the failing test**

`tests/subscriptions.test.ts` (the XML is the shape the test account returned on 2026-10-08, and the transaction shape from NMI's Query API reference):

```ts
import { test, expect } from "bun:test";
import { brandOf, parseCharges, parsePlans, parseSubscriptions } from "../src/server/subscriptions";

const SUB = `<?xml version="1.0" encoding="UTF-8"?>
<nm_response><subscription id="6622880648"><subscription_id>6622880648</subscription_id><plan><plan_id>quarter</plan_id><plan_name>Quarterly Plan</plan_name><plan_amount>100.00</plan_amount><plan_payments>10</plan_payments><month_frequency>3</month_frequency><day_of_month>1</day_of_month></plan><next_charge_date>2027-01-01</next_charge_date><completed_payments>2</completed_payments><email>ada@example.com</email><cc_number>4xxxxxxxxxxx1111</cc_number><cc_exp>1029</cc_exp><cc_bin>411111</cc_bin></subscription><subscription id="6298842692"><subscription_id>6298842692</subscription_id><plan><plan_id>theplan</plan_id><plan_name>The Plan</plan_name><plan_amount>10.00</plan_amount><plan_payments>until_canceled</plan_payments><day_frequency>30</day_frequency></plan><next_charge_date>2026-10-11</next_charge_date><completed_payments>0</completed_payments><email></email><cc_number>5xxxxxxxxxxx1111</cc_number><cc_exp>1130</cc_exp></subscription></nm_response>`;

test("subscriptions are read with their plan, next charge and card", () => {
  const [a, b] = parseSubscriptions(SUB);
  expect(a).toEqual({
    id: "6622880648",
    plan: { id: "quarter", name: "Quarterly Plan", amount: 10000, every: { unit: "month", count: 3 }, payments: 10 },
    nextChargeDate: "2027-01-01", completedPayments: 2,
    card: { brand: "visa", last4: "1111", exp: "1029" }, email: "ada@example.com",
  });
  expect(b!.plan).toEqual({ id: "theplan", name: "The Plan", amount: 1000, every: { unit: "day", count: 30 }, payments: null });
  expect(b!.card.brand).toBe("mastercard");
  expect(b!.email).toBeNull();
});

test("an empty answer is no subscriptions", () => {
  expect(parseSubscriptions(`<?xml version="1.0"?><nm_response></nm_response>`)).toEqual([]);
});

test("a plan made by a checkout has no name, and is called by its price", () => {
  const xml = SUB.replace("<plan_name>The Plan</plan_name>", "<plan_name></plan_name>");
  expect(parseSubscriptions(xml)[1]!.plan.name).toBe("");
});

test("saved plans are read, with until_cancelled spelled either way", () => {
  const xml = `<nm_response><plan id="theplan"><plan_id>theplan</plan_id><plan_name>The Plan</plan_name><plan_amount>10.00</plan_amount><day_frequency>30</day_frequency><month_frequency></month_frequency><day_of_month></day_of_month><plan_payments>until_cancelled</plan_payments></plan><plan id="quarter"><plan_id>quarter</plan_id><plan_name>Quarterly Plan</plan_name><plan_amount>100.00</plan_amount><day_frequency></day_frequency><month_frequency>3</month_frequency><day_of_month>1</day_of_month><plan_payments>10</plan_payments></plan></nm_response>`;
  expect(parsePlans(xml)).toEqual([
    { id: "theplan", name: "The Plan", amount: 1000, every: { unit: "day", count: 30 }, payments: null },
    { id: "quarter", name: "Quarterly Plan", amount: 10000, every: { unit: "month", count: 3 }, payments: 10 },
  ]);
});

const tx = (id: string, actions: string) => `<transaction><transaction_id>${id}</transaction_id><condition>complete</condition>${actions}</transaction>`;
const action = (type: string, amount: string, date: string, success: string) =>
  `<action><amount>${amount}</amount><action_type>${type}</action_type><date>${date}</date><success>${success}</success></action>`;

test("charges come back newest first, as paid, declined or refunded", () => {
  const xml = `<nm_response>${tx("1", action("sale", "29.00", "20260807120000", "1"))}${
    tx("2", action("sale", "29.00", "20260907120000", "0"))}${
    tx("3", action("sale", "29.00", "20261007120000", "1") + action("refund", "-29.00", "20261008090000", "1"))}</nm_response>`;
  expect(parseCharges(xml)).toEqual([
    { id: "3", date: "2026-10-07T12:00:00Z", amount: 2900, status: "refunded", receiptUrl: null },
    { id: "2", date: "2026-09-07T12:00:00Z", amount: 2900, status: "declined", receiptUrl: null },
    { id: "1", date: "2026-08-07T12:00:00Z", amount: 2900, status: "paid", receiptUrl: null },
  ]);
});

test("a transaction with no sale in it is left out", () => {
  expect(parseCharges(`<nm_response>${tx("9", action("validate", "0.00", "20260807120000", "1"))}</nm_response>`)).toEqual([]);
});

test("the brand is told from the masked number", () => {
  expect(brandOf("4xxxxxxxxxxx1111")).toBe("visa");
  expect(brandOf("5xxxxxxxxxxx1111")).toBe("mastercard");
  expect(brandOf("3xxxxxxxxxx1111")).toBe("amex");
  expect(brandOf("6xxxxxxxxxxx0009")).toBe("discover");
  expect(brandOf("")).toBeNull();
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `bun test tests/subscriptions.test.ts`
Expected: FAIL, cannot find module.

- [ ] **Step 3: Write `src/server/subscriptions.ts`**

```ts
import type { Charge, Plan, Subscription } from "../shared/portal";

/*
  The gateway's Query API answers in XML. These read the three reports the portal needs. They take what is
  there and nothing else: a missing field is empty, never a guess.
*/

const field = (xml: string, tag: string): string => xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1]?.trim() ?? "";
/** Each `<tag ...>...</tag>` block at any depth, in order. */
const blocks = (xml: string, tag: string): string[] => xml.match(new RegExp(`<${tag}[ >][\\s\\S]*?</${tag}>`, "g")) ?? [];
const cents = (amount: string): number => {
  const n = Math.round(Math.abs(Number(amount)) * 100);
  return Number.isSafeInteger(n) ? n : 0;
};
const count = (text: string): number => (/^\d+$/.test(text) ? Number(text) : 0);

/** The gateway masks a card as its first digit, x's, and its last four. The first digit names the network. */
export function brandOf(mask: string): string | null {
  return ({ "3": "amex", "4": "visa", "5": "mastercard", "2": "mastercard", "6": "discover" } as Record<string, string>)[mask[0] ?? ""] ?? null;
}

function toPlan(xml: string): Plan {
  const months = count(field(xml, "month_frequency"));
  const payments = field(xml, "plan_payments");
  return {
    id: field(xml, "plan_id"), name: field(xml, "plan_name"), amount: cents(field(xml, "plan_amount")),
    every: months > 0 ? { unit: "month", count: months } : { unit: "day", count: count(field(xml, "day_frequency")) || 1 },
    // The two reports spell "until canceled" differently. Anything that is not a number means no end.
    payments: /^\d+$/.test(payments) && Number(payments) > 0 ? Number(payments) : null,
  };
}

export function parseSubscriptions(xml: string): Subscription[] {
  return blocks(xml, "subscription").map((b) => {
    const mask = field(b, "cc_number");
    return {
      id: field(b, "subscription_id"), plan: toPlan(blocks(b, "plan")[0] ?? ""),
      nextChargeDate: /^\d{4}-\d{2}-\d{2}$/.test(field(b, "next_charge_date")) ? field(b, "next_charge_date") : null,
      completedPayments: count(field(b, "completed_payments")),
      card: { brand: mask ? brandOf(mask) : null, last4: mask ? mask.slice(-4) : null, exp: field(b, "cc_exp") || null },
      email: field(b, "email") || null,
    };
  }).filter((s) => s.id !== "");
}

export function parsePlans(xml: string): Plan[] {
  return blocks(xml, "plan").map(toPlan).filter((p) => p.id !== "");
}

/** `20260807120000`, which the gateway gives in UTC, as an ISO timestamp. */
const isoDate = (d: string): string =>
  /^\d{14}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${d.slice(8, 10)}:${d.slice(10, 12)}:${d.slice(12, 14)}Z` : "";

/** A subscription's payments, newest first. A transaction with no sale in it (a card check, say) is not a payment. */
export function parseCharges(xml: string): Charge[] {
  const charges: Charge[] = [];
  for (const t of blocks(xml, "transaction")) {
    const actions = blocks(t, "action").map((a) => ({
      type: field(a, "action_type"), amount: field(a, "amount"), date: field(a, "date"), ok: field(a, "success") === "1",
    }));
    const sale = actions.find((a) => a.type === "sale");
    if (!sale || !isoDate(sale.date)) continue;
    const refunded = actions.some((a) => a.type === "refund" && a.ok);
    charges.push({
      id: field(t, "transaction_id"), date: isoDate(sale.date), amount: cents(sale.amount),
      status: !sale.ok ? "declined" : refunded ? "refunded" : "paid", receiptUrl: null,
    });
  }
  return charges.sort((a, b) => b.date.localeCompare(a.date));
}
```

- [ ] **Step 4: Add the four calls to `src/server/gateway.ts`**

Import the parsers at the top: `import { parseCharges, parsePlans, parseSubscriptions } from "./subscriptions";` and the types `import type { Charge, Plan, Subscription } from "../shared/portal";`. Inside `createGateway`, above `return {`, add:

```ts
  /** A read of the Query API. An answer that is not the gateway's own XML, or is an error, is "could not ask". */
  async function query(securityKey: string, params: Record<string, string>): Promise<string> {
    const xml = await post("/api/query.php", form(securityKey, params));
    if (!xml.includes("<nm_response") || xmlText(xml, "error_response")) throw new GatewayUnreachable("the gateway could not answer");
    return xml;
  }
```

and inside the returned object, after `getVaultCustomer`:

```ts
    /** One subscription, or null when the account has none by that ID (never made, finished, or cancelled). */
    async getSubscription(securityKey: string, id: string): Promise<Subscription | null> {
      return parseSubscriptions(await query(securityKey, { report_type: "recurring", subscription_id: id }))
        .find((s) => s.id === id) ?? null;
    },
    async listSubscriptions(securityKey: string): Promise<Subscription[]> {
      return parseSubscriptions(await query(securityKey, { report_type: "recurring" }));
    },
    /** The account's saved plans. */
    async listPlans(securityKey: string): Promise<Plan[]> {
      return parsePlans(await query(securityKey, { report_type: "recurring_plans" }));
    },
    /** The payments the gateway has taken for a subscription, approved and declined. */
    async listCharges(securityKey: string, id: string): Promise<Charge[]> {
      return parseCharges(await query(securityKey, { subscription_id: id }));
    },
```

- [ ] **Step 5: Teach the test gateway the same four calls**

In `tests/helpers.ts`, import `type { Charge, Plan, Subscription } from "../src/shared/portal"`, and add to the `gateway` object in `stubGateway` (and to its return type):

```ts
    subscriptions: [] as Subscription[],
    plans: [] as Plan[],
    charges: {} as Record<string, Charge[]>,
    subscriptionsDown: false,
    chargesDown: false,
    async getSubscription(_key: string, id: string) {
      if (gateway.subscriptionsDown) throw new GatewayUnreachable("down");
      return gateway.subscriptions.find((s) => s.id === id) ?? null;
    },
    async listSubscriptions(_key: string) {
      if (gateway.subscriptionsDown) throw new GatewayUnreachable("down");
      return gateway.subscriptions;
    },
    async listPlans(_key: string) {
      if (gateway.subscriptionsDown) throw new GatewayUnreachable("down");
      return gateway.plans;
    },
    async listCharges(_key: string, id: string) {
      if (gateway.chargesDown) throw new GatewayUnreachable("down");
      return gateway.charges[id] ?? [];
    },
```

- [ ] **Step 6: Run everything**

Run: `bun test && bun run typecheck`
Expected: all pass.

- [ ] **Step 7: Commit**

```bash
git add src/server/subscriptions.ts src/server/gateway.ts tests/subscriptions.test.ts tests/helpers.ts
git commit -m "Read subscriptions, plans and their payments from the gateway"
```

---

### Task 3: Storing portals and links

**Files:**
- Modify: `src/server/db.ts`
- Create: `src/server/portalLinks.ts`
- Test: `tests/portalLinks.test.ts`, add to `tests/db.test.ts`

**Interfaces:**
- Consumes: `portalConfigSchema`, `PortalConfig`, `Ended` (Task 1), `SecretBox` from `src/server/secretBox.ts`.
- Produces on `Db`: `insertPortal(id, config, workspaceId)`, `getPortal(id) → PortalRow | null`, `updatePortal(id, config) → boolean`, `deletePortal(id) → boolean`, `listPortals(workspaceId) → PortalRow[]`, `insertLink(row)`, `getLinkByHash(hash) → LinkRow | null`, `getLink(id) → LinkRow | null`, `listLinks(portalId) → LinkRow[]`, `revokeLink(id, at) → boolean`, `endLink(id, ended)`, `getLinkByPayment(paymentId) → LinkRow | null`. `newId` accepts `"po"` and `"ml"`. Types `PortalRow = { id; config: PortalConfig; createdAt; updatedAt; workspaceId }`, `LinkRow = { id; portalId; subscriptionId; createdAt; expiresAt: string | null; revokedAt: string | null; ended: Ended | null; paymentId: string | null; sealedToken: string | null }`.
- Produces `createLinks(db, box, now)` with `create(portalId, subscriptionId, opts?: { expiresIn?: number; paymentId?: string }) → { id, token, expiresAt }`, `open(token) → LinkRow | null` (usable links only), `tokenFor(paymentId) → string | null`.

- [ ] **Step 1: Write the failing test**

`tests/portalLinks.test.ts`:

```ts
import { test, expect } from "bun:test";
import { createDb } from "../src/server/db";
import { createLinks } from "../src/server/portalLinks";
import { createSecretBox } from "../src/server/secretBox";
import { parsePortal } from "../src/shared/portal";

function setup() {
  const db = createDb(":memory:");
  let t = Date.parse("2026-10-08T12:00:00Z");
  const links = createLinks(db, createSecretBox("test-secret"), () => t);
  const parsed = parsePortal({ name: "Members" });
  if (!parsed.ok) throw new Error("bad portal");
  db.insertPortal("po_1", parsed.config, "local");
  return { db, links, advance: (ms: number) => { t += ms; } };
}

test("a link opens with its token, and the token is not in the database", () => {
  const { db, links } = setup();
  const made = links.create("po_1", "777");
  expect(made.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(links.open(made.token)).toMatchObject({ id: made.id, portalId: "po_1", subscriptionId: "777", expiresAt: null });
  expect(JSON.stringify(db.listLinks("po_1"))).not.toContain(made.token);
});

test("a wrong token, an expired link and a revoked link all open nothing", () => {
  const { db, links, advance } = setup();
  expect(links.open("nope")).toBeNull();
  expect(links.open("")).toBeNull();

  const short = links.create("po_1", "777", { expiresIn: 60 });
  expect(short.expiresAt).toBe("2026-10-08T12:01:00.000Z");
  expect(links.open(short.token)).not.toBeNull();
  advance(61_000);
  expect(links.open(short.token)).toBeNull();

  const revoked = links.create("po_1", "777");
  expect(db.revokeLink(revoked.id, "2026-10-08T12:05:00.000Z")).toBe(true);
  expect(links.open(revoked.token)).toBeNull();
});

test("a link made for a payment can be found again by that payment", () => {
  const { db, links } = setup();
  const made = links.create("po_1", "777", { paymentId: "pay_1" });
  expect(links.tokenFor("pay_1")).toBe(made.token);
  expect(links.tokenFor("pay_other")).toBeNull();
  // Sealed, so the database alone does not give the token away.
  expect(JSON.stringify(db.listLinks("po_1"))).not.toContain(made.token);
  // A link made through the API keeps no copy at all.
  expect(db.getLink(links.create("po_1", "888").id)!.sealedToken).toBeNull();
});

test("cancelling is remembered on the link", () => {
  const { db, links } = setup();
  const made = links.create("po_1", "777");
  const ended = { at: "2026-10-08T12:00:00.000Z", planName: "Gold", amount: 2900, every: { unit: "month" as const, count: 1 }, paidThrough: "2026-11-07" };
  db.endLink(made.id, ended);
  expect(links.open(made.token)!.ended).toEqual(ended);
});

test("a portal stored before a setting existed is read with that setting's default", () => {
  const { db } = setup();
  db.insertPortal("po_old", { name: "Old" } as any, "local");
  expect(db.getPortal("po_old")!.config.actions.cancel).toBe(true);
  expect(db.listPortals("local").map((p) => p.id).sort()).toEqual(["po_1", "po_old"]);
  expect(db.listPortals("other")).toEqual([]);
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `bun test tests/portalLinks.test.ts`
Expected: FAIL, cannot find module `../src/server/portalLinks`.

- [ ] **Step 3: Add the tables and accessors to `src/server/db.ts`**

Change the `newId` prefix type to `"co" | "pay" | "cv" | "ws" | "po" | "ml"`. Import `portalConfigSchema, type Ended, type PortalConfig` from `../shared/portal`. Add the types:

```ts
export type PortalRow = { id: string; config: PortalConfig; createdAt: string; updatedAt: string; workspaceId: string };
/**
  A subscriber's way in. `sealedToken` is kept only for a link a checkout made, so its receipt can show the link
  again. `ended` is what was true when the subscriber cancelled through the portal.
*/
export type LinkRow = {
  id: string; portalId: string; subscriptionId: string; createdAt: string;
  expiresAt: string | null; revokedAt: string | null; ended: Ended | null; paymentId: string | null; sealedToken: string | null;
};
```

After the `meta` table is created:

```ts
  db.run(`CREATE TABLE IF NOT EXISTS portals (
    id TEXT PRIMARY KEY, config TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, workspace_id TEXT NOT NULL)`);
  db.run(`CREATE TABLE IF NOT EXISTS portal_links (
    id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, portal_id TEXT NOT NULL, subscription_id TEXT NOT NULL,
    created_at TEXT NOT NULL, expires_at TEXT, revoked_at TEXT, ended TEXT, payment_id TEXT, sealed_token TEXT)`);
```

Beside `toCheckout`:

```ts
  // Read the way a checkout is: through its schema, so a setting added later has its default.
  const toPortal = (r: any): PortalRow => {
    const stored = JSON.parse(r.config);
    const parsed = portalConfigSchema.safeParse(stored);
    return { id: r.id, config: parsed.success ? parsed.data : stored, createdAt: r.created_at, updatedAt: r.updated_at, workspaceId: r.workspace_id };
  };
  const toLink = (r: any): LinkRow => ({
    id: r.id, portalId: r.portal_id, subscriptionId: r.subscription_id, createdAt: r.created_at,
    expiresAt: r.expires_at, revokedAt: r.revoked_at, ended: r.ended ? JSON.parse(r.ended) : null,
    paymentId: r.payment_id, sealedToken: r.sealed_token,
  });
```

In the returned object:

```ts
    insertPortal(id: string, config: PortalConfig, workspaceId: string) {
      db.query("INSERT INTO portals (id, config, created_at, updated_at, workspace_id) VALUES (?, ?, ?, ?, ?)")
        .run(id, JSON.stringify(config), now(), now(), workspaceId);
    },
    getPortal(id: string): PortalRow | null {
      const r = db.query("SELECT * FROM portals WHERE id = ?").get(id);
      return r ? toPortal(r) : null;
    },
    updatePortal(id: string, config: PortalConfig): boolean {
      return db.query("UPDATE portals SET config = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(config), now(), id).changes > 0;
    },
    /** The portal goes. Its links stay as rows and open nothing, since there is no portal to show them in. */
    deletePortal(id: string): boolean {
      return db.query("DELETE FROM portals WHERE id = ?").run(id).changes > 0;
    },
    listPortals(workspaceId: string): PortalRow[] {
      return db.query("SELECT * FROM portals WHERE workspace_id = ? ORDER BY created_at DESC").all(workspaceId).map(toPortal);
    },
    insertLink(l: { id: string; tokenHash: string; portalId: string; subscriptionId: string; createdAt: string; expiresAt: string | null; paymentId: string | null; sealedToken: string | null }) {
      db.query(`INSERT INTO portal_links (id, token_hash, portal_id, subscription_id, created_at, expires_at, payment_id, sealed_token)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(l.id, l.tokenHash, l.portalId, l.subscriptionId, l.createdAt, l.expiresAt, l.paymentId, l.sealedToken);
    },
    getLinkByHash(tokenHash: string): LinkRow | null {
      const r = db.query("SELECT * FROM portal_links WHERE token_hash = ?").get(tokenHash);
      return r ? toLink(r) : null;
    },
    getLink(id: string): LinkRow | null {
      const r = db.query("SELECT * FROM portal_links WHERE id = ?").get(id);
      return r ? toLink(r) : null;
    },
    getLinkByPayment(paymentId: string): LinkRow | null {
      const r = db.query("SELECT * FROM portal_links WHERE payment_id = ?").get(paymentId);
      return r ? toLink(r) : null;
    },
    listLinks(portalId: string): LinkRow[] {
      return db.query("SELECT * FROM portal_links WHERE portal_id = ? ORDER BY created_at DESC").all(portalId).map(toLink);
    },
    revokeLink(id: string, at: string): boolean {
      return db.query("UPDATE portal_links SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(at, id).changes > 0;
    },
    endLink(id: string, ended: Ended) {
      db.query("UPDATE portal_links SET ended = ? WHERE id = ?").run(JSON.stringify(ended), id);
    },
```

Also delete a workspace's portals in `deleteWorkspace`, inside its transaction: `db.query("DELETE FROM portals WHERE workspace_id = ?").run(id);`.

- [ ] **Step 4: Write `src/server/portalLinks.ts`**

```ts
import { createHash, randomBytes } from "node:crypto";
import { newId, type Db, type LinkRow } from "./db";
import type { SecretBox } from "./secretBox";

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

/**
  The private links subscribers manage their subscriptions through. A link is opened by its token, and only
  the token's hash is stored, the way a workspace's cookie is. The one exception is a link a checkout made at
  payment: its receipt has to show the link each time it is opened, so that token is also kept sealed.
*/
export function createLinks(db: Db, box: SecretBox, now: () => number = Date.now) {
  return {
    create(portalId: string, subscriptionId: string, opts: { expiresIn?: number; paymentId?: string } = {}) {
      const id = newId("ml"), token = randomBytes(32).toString("base64url");
      const expiresAt = opts.expiresIn ? new Date(now() + opts.expiresIn * 1000).toISOString() : null;
      db.insertLink({
        id, tokenHash: hash(token), portalId, subscriptionId, createdAt: new Date(now()).toISOString(), expiresAt,
        paymentId: opts.paymentId ?? null, sealedToken: opts.paymentId ? box.seal(token) : null,
      });
      return { id, token, expiresAt };
    },
    /** The link a token opens, or null for one that is unknown, revoked or past its expiry. The caller answers all three alike. */
    open(token: string): LinkRow | null {
      if (!token) return null;
      const link = db.getLinkByHash(hash(token));
      if (!link || link.revokedAt) return null;
      if (link.expiresAt && Date.parse(link.expiresAt) <= now()) return null;
      return link;
    },
    /** The token of the link made when this payment started a subscription, for its receipt. */
    tokenFor(paymentId: string): string | null {
      const link = db.getLinkByPayment(paymentId);
      return link?.sealedToken && !link.revokedAt ? box.open(link.sealedToken) : null;
    },
  };
}
export type Links = ReturnType<typeof createLinks>;
```

- [ ] **Step 5: Run everything**

Run: `bun test && bun run typecheck`
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add src/server/db.ts src/server/portalLinks.ts tests/portalLinks.test.ts
git commit -m "Store portals and the private links that open them"
```

---

### Task 4: The merchant's API: portals, links, plans and subscriptions

**Files:**
- Modify: `src/server/app.ts` (`Deps`, routes), `src/server/index.ts` (share one secret box), `tests/access.test.ts` (new routes in the guarded list)
- Test: `tests/portalApi.test.ts`

**Interfaces:**
- Consumes: Tasks 1 to 3.
- Produces: `Deps.secretBox?: SecretBox`. Routes `GET|POST /api/portals`, `GET|PATCH|DELETE /api/portals/:id`, `GET|POST /api/portals/:id/links`, `DELETE /api/portals/:id/links/:linkId`, `GET /api/plans?mode=`, `GET /api/subscriptions?mode=`. A portal's view is `{ id, config }`. A new link is `{ id, url, expiresAt }` with `url = <origin>/m/<token>`. Listed links are `{ id, subscriptionId, createdAt, expiresAt, revokedAt, ended: boolean }` with no token. Inside `createRoutes`, `links: Links` and `ownedPortal(workspace, id)` are available to Task 5 and 6.

- [ ] **Step 1: Write the failing test**

`tests/portalApi.test.ts`:

```ts
import { test, expect, afterEach } from "bun:test";
import { startTestServer, json } from "./helpers";
import type { Subscription } from "../src/shared/portal";

let s: ReturnType<typeof startTestServer>;
afterEach(() => s?.stop());

export const SUB: Subscription = {
  id: "777", plan: { id: "gold", name: "Gold", amount: 2900, every: { unit: "month", count: 1 }, payments: null },
  nextChargeDate: "2026-11-07", completedPayments: 1, card: { brand: "visa", last4: "1111", exp: "1029" }, email: "ada@example.com",
};
const make = async (body: unknown = { name: "Members" }) => {
  const res = await fetch(`${s.url}/api/portals`, json("POST", body));
  return { res, data: await res.json() as any };
};

test("a portal is created with defaults, listed, changed and deleted", async () => {
  s = startTestServer();
  const { res, data } = await make();
  expect(res.status).toBe(201);
  expect(data.id).toMatch(/^po_/);
  expect(data.config.actions.cancel).toBe(true);

  const list = await (await fetch(`${s.url}/api/portals`)).json() as any;
  expect(list.portals.map((p: any) => p.id)).toEqual([data.id]);

  const patched = await fetch(`${s.url}/api/portals/${data.id}`, json("PATCH", { actions: { cancel: false } }));
  expect((await patched.json() as any).config.actions).toMatchObject({ cancel: false, switchPlan: true });

  const bad = await fetch(`${s.url}/api/portals/${data.id}`, json("PATCH", { name: "" }));
  expect(bad.status).toBe(422);

  expect((await fetch(`${s.url}/api/portals/${data.id}`, { method: "DELETE" })).status).toBe(204);
  expect((await fetch(`${s.url}/api/portals/${data.id}`)).status).toBe(404);
});

test("a link is made for a subscription the gateway has, and its token is shown once", async () => {
  s = startTestServer();
  s.gateway.subscriptions = [SUB];
  const { data } = await make();
  const res = await fetch(`${s.url}/api/portals/${data.id}/links`, json("POST", { subscriptionId: "777" }));
  expect(res.status).toBe(201);
  const link = await res.json() as any;
  expect(link.url).toMatch(new RegExp(`^${s.url}/m/[A-Za-z0-9_-]{43}$`));
  expect(link.expiresAt).toBeNull();

  const listed = await (await fetch(`${s.url}/api/portals/${data.id}/links`)).json() as any;
  expect(listed.links).toEqual([{ id: link.id, subscriptionId: "777", createdAt: expect.any(String), expiresAt: null, revokedAt: null, ended: false }]);
  expect(JSON.stringify(listed)).not.toContain(link.url.split("/m/")[1]);
});

test("a link is refused for a subscription the gateway does not have, and when the gateway cannot be asked", async () => {
  s = startTestServer();
  const { data } = await make();
  const unknown = await fetch(`${s.url}/api/portals/${data.id}/links`, json("POST", { subscriptionId: "404" }));
  expect(unknown.status).toBe(422);
  expect((await unknown.json() as any).errors[0]).toEqual({ field: "subscriptionId", message: "The gateway has no subscription with this ID in this account." });

  s.gateway.subscriptionsDown = true;
  expect((await fetch(`${s.url}/api/portals/${data.id}/links`, json("POST", { subscriptionId: "777" }))).status).toBe(502);

  const shape = await fetch(`${s.url}/api/portals/${data.id}/links`, json("POST", { subscriptionId: "777", expiresIn: 5 }));
  expect(shape.status).toBe(422);
});

test("a link can be given an expiry and can be revoked", async () => {
  s = startTestServer();
  s.gateway.subscriptions = [SUB];
  const { data } = await make();
  const link = await (await fetch(`${s.url}/api/portals/${data.id}/links`, json("POST", { subscriptionId: "777", expiresIn: 3600 }))).json() as any;
  expect(Date.parse(link.expiresAt) - Date.now()).toBeGreaterThan(3_500_000);
  expect((await fetch(`${s.url}/api/portals/${data.id}/links/${link.id}`, { method: "DELETE" })).status).toBe(204);
  expect((await fetch(`${s.url}/api/portals/${data.id}/links/${link.id}`, { method: "DELETE" })).status).toBe(404);
});

test("the builder can list the account's plans and subscriptions", async () => {
  s = startTestServer();
  s.gateway.subscriptions = [SUB];
  s.gateway.plans = [SUB.plan];
  expect(await (await fetch(`${s.url}/api/plans?mode=test`)).json()).toEqual({ available: true, plans: [SUB.plan] });
  expect(await (await fetch(`${s.url}/api/subscriptions?mode=test`)).json()).toEqual({ available: true, subscriptions: [SUB] });
  // No keys for live in the test server.
  expect(await (await fetch(`${s.url}/api/plans?mode=live`)).json()).toEqual({ available: false, plans: [] });
  s.gateway.subscriptionsDown = true;
  expect(await (await fetch(`${s.url}/api/subscriptions?mode=test`)).json()).toEqual({ available: false, subscriptions: [] });
  expect((await fetch(`${s.url}/api/plans`)).status).toBe(400);
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `bun test tests/portalApi.test.ts`
Expected: FAIL with 404s.

- [ ] **Step 3: Wire the dependencies**

In `src/server/app.ts`: import `parsePortal, type PortalConfig` from `../shared/portal`, `createLinks` from `./portalLinks`, `type SecretBox` from `./secretBox`, `type PortalRow` from `./db`. Add to `Deps`:

```ts
  /** Seals what must be read back later: saved keys, and the link a receipt shows. Left out, one nothing else can open. */
  secretBox?: SecretBox;
```

In `createRoutes`, replace the `workspaces` line with:

```ts
  const box = deps.secretBox ?? createSecretBox(crypto.randomUUID());
  const workspaces = deps.workspaces ?? createWorkspaces(db, box);
  const links = createLinks(db, box, now);
```

and beside `owned`:

```ts
  /** A portal, for the workspace that owns it. */
  const ownedPortal = (workspace: string, id: string): PortalRow | null => {
    const row = db.getPortal(id);
    return row && row.workspaceId === workspace ? row : null;
  };
  const portalView = (id: string, config: PortalConfig) => ({ id, config });
  const origin = (req: Request) => hosted?.origin ?? new URL(req.url).origin;
  /** `?mode=` as the builder's lookups take it, or null for anything else. */
  const modeOf = (req: Request): Mode | null => {
    const modes = new URL(req.url).searchParams.getAll("mode");
    return modes.length === 1 && (modes[0] === "test" || modes[0] === "live") ? modes[0] : null;
  };
  const linkSchema = z.object({
    subscriptionId: z.string({ required_error: "Enter a subscription ID", invalid_type_error: "Enter a subscription ID" }).trim().min(1, "Enter a subscription ID").max(40),
    expiresIn: z.number().int().min(60, "A link lasts at least a minute").max(60 * 60 * 24 * 365, "A link lasts at most a year").optional(),
  });
```

In `src/server/index.ts`, make one box and pass it twice:

```ts
const box = createSecretBox(hosting.secret ?? localSecret(join(hosting.dataDir, "keys.secret")));
```

then `workspaces: createWorkspaces(db, box), secretBox: box,` in `deps`.

- [ ] **Step 4: Add the routes** (in the returned object, after `/api/checkouts/:id`)

```ts
    "/api/portals": {
      GET: merchant((_req: Request, workspace) => Response.json({
        portals: db.listPortals(workspace).map((p) => ({ ...portalView(p.id, p.config), createdAt: p.createdAt, updatedAt: p.updatedAt })),
      })),
      POST: merchant(async (req: Request, workspace) => {
        const body = await readJson(req);
        if (!body.ok) return Response.json({ error: "Invalid JSON" }, { status: 400 });
        const parsed = parsePortal(body.value);
        if (!parsed.ok) return Response.json({ errors: parsed.errors }, { status: 422 });
        if (hosted && db.listPortals(workspace).length >= HOSTED_CHECKOUT_LIMIT)
          return Response.json({ error: `A workspace holds at most ${HOSTED_CHECKOUT_LIMIT} portals. Delete one to make another.` }, { status: 409 });
        const id = newId("po");
        db.insertPortal(id, parsed.config, workspace);
        return Response.json(portalView(id, parsed.config), { status: 201 });
      }),
    },

    "/api/portals/:id": {
      GET: merchant((req: Req, workspace) => {
        const row = ownedPortal(workspace, req.params.id!);
        return row ? Response.json(portalView(row.id, row.config)) : notFound();
      }),
      PATCH: merchant(async (req: Req, workspace) => {
        const row = ownedPortal(workspace, req.params.id!);
        if (!row) return notFound();
        const body = await readJson(req);
        if (!body.ok) return Response.json({ error: "Invalid JSON" }, { status: 400 });
        const parsed = parsePortal(deepMerge(row.config, body.value));
        if (!parsed.ok) return Response.json({ errors: parsed.errors }, { status: 422 });
        db.updatePortal(row.id, parsed.config);
        return Response.json(portalView(row.id, parsed.config));
      }),
      DELETE: merchant((req: Req, workspace) =>
        ownedPortal(workspace, req.params.id!) && db.deletePortal(req.params.id!) ? new Response(null, { status: 204 }) : notFound()),
    },

    // A subscriber's private link. The answer to POST is the only time the link is shown: only its hash is kept.
    "/api/portals/:id/links": {
      GET: merchant((req: Req, workspace) => {
        const row = ownedPortal(workspace, req.params.id!);
        if (!row) return notFound();
        return Response.json({
          links: db.listLinks(row.id).map((l) => ({
            id: l.id, subscriptionId: l.subscriptionId, createdAt: l.createdAt, expiresAt: l.expiresAt, revokedAt: l.revokedAt, ended: l.ended !== null,
          })),
        });
      }),
      POST: merchant(async (req: Req, workspace) => {
        const row = ownedPortal(workspace, req.params.id!);
        if (!row) return notFound();
        const body = await readJson(req);
        if (!body.ok) return Response.json({ error: "Invalid JSON" }, { status: 400 });
        const parsed = linkSchema.safeParse(body.value);
        if (!parsed.success)
          return Response.json({ errors: parsed.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })) }, { status: 422 });
        const keys = keysOf(workspace, row.config.mode);
        if (!keys) return Response.json({ error: KEYS_REQUIRED }, { status: 401 });
        try {
          // A link to a subscription the account does not have would open a page that says it has ended.
          if (!(await gateway.getSubscription(keys.securityKey, parsed.data.subscriptionId)))
            return Response.json({ errors: [{ field: "subscriptionId", message: "The gateway has no subscription with this ID in this account." }] }, { status: 422 });
        } catch (e) {
          if (!(e instanceof GatewayUnreachable)) throw e;
          return Response.json({ error: "The gateway could not be reached to check this subscription. Try again in a moment." }, { status: 502 });
        }
        const made = links.create(row.id, parsed.data.subscriptionId, { expiresIn: parsed.data.expiresIn });
        return Response.json({ id: made.id, url: `${origin(req)}/m/${made.token}`, expiresAt: made.expiresAt }, { status: 201 });
      }),
    },

    "/api/portals/:id/links/:linkId": {
      DELETE: merchant((req: Req, workspace) => {
        const row = ownedPortal(workspace, req.params.id!);
        const link = row ? db.getLink(req.params.linkId!) : null;
        if (!link || link.portalId !== row!.id) return notFound();
        return db.revokeLink(link.id, new Date(now()).toISOString()) ? new Response(null, { status: 204 }) : notFound();
      }),
    },

    // For the builder's pickers. `available` is false when the mode has no keys or the gateway could not be asked.
    "/api/plans": {
      GET: merchant(async (req: Request, workspace) => {
        const mode = modeOf(req);
        if (!mode) return Response.json({ error: "mode must be test or live" }, { status: 400 });
        const keys = keysOf(workspace, mode);
        try {
          return Response.json(keys ? { available: true, plans: await gateway.listPlans(keys.securityKey) } : { available: false, plans: [] });
        } catch (e) {
          if (!(e instanceof GatewayUnreachable)) throw e;
          return Response.json({ available: false, plans: [] });
        }
      }),
    },
    "/api/subscriptions": {
      GET: merchant(async (req: Request, workspace) => {
        const mode = modeOf(req);
        if (!mode) return Response.json({ error: "mode must be test or live" }, { status: 400 });
        const keys = keysOf(workspace, mode);
        try {
          return Response.json(keys ? { available: true, subscriptions: await gateway.listSubscriptions(keys.securityKey) } : { available: false, subscriptions: [] });
        } catch (e) {
          if (!(e instanceof GatewayUnreachable)) throw e;
          return Response.json({ available: false, subscriptions: [] });
        }
      }),
    },
```

- [ ] **Step 5: Add the new routes to the access test**

`tests/access.test.ts` holds a list of merchant routes that must refuse a caller from another machine (the entry `["templates", "/api/templates"]` is one). Add, in the same form: `["portals", "/api/portals"]`, `["plans", "/api/plans?mode=test"]`, `["subscriptions", "/api/subscriptions?mode=test"]`.

- [ ] **Step 6: Run everything**

Run: `bun test && bun run typecheck`
Expected: all pass.

- [ ] **Step 7: Commit**

```bash
git add src/server/app.ts src/server/index.ts tests/portalApi.test.ts tests/access.test.ts
git commit -m "Add the API for portals and subscriber links"
```

---

### Task 5: The subscriber's routes

**Files:**
- Create: `src/server/manage.ts`
- Modify: `src/server/app.ts` (limiter, mount four routes)
- Test: `tests/manage.test.ts`

**Interfaces:**
- Consumes: `links.open`, `db.getPortal`, `db.endLink`, `db.getPayment`, gateway calls from Task 2, `checkCard` from Task 1, `gateway.transact`.
- Produces: `GET /api/manage/:token` → `PublicPortal`. `POST /api/manage/:token/plan { planId }`, `POST /api/manage/:token/card { number, expMonth, expYear }`, `POST /api/manage/:token/cancel` → each answers `200` with the fresh `PublicPortal`. Refusals: `404 { error: "This link no longer works" }`, `403 { error: "This isn't available for this subscription." }` for an action that is off, `409 { error: "This subscription has ended." }`, `422 { errors }`, `429 { error: TOO_MANY }`, `502 { error: "We can't reach the payment system right now. Try again in a moment." }`. `Deps.limits.manage?: RateLimiter`. Export `MANAGE_PER_MINUTE = 30` from `app.ts`.

- [ ] **Step 1: Write the failing test**

`tests/manage.test.ts`:

```ts
import { test, expect, afterEach, spyOn } from "bun:test";
import { startTestServer, stubGateway, json } from "./helpers";
import type { Plan, Subscription } from "../src/shared/portal";

let s: ReturnType<typeof startTestServer>;
afterEach(() => s?.stop());

const GOLD: Plan = { id: "gold", name: "Gold", amount: 2900, every: { unit: "month", count: 1 }, payments: null };
const SILVER: Plan = { id: "silver", name: "Silver", amount: 1500, every: { unit: "month", count: 1 }, payments: null };
const HIDDEN: Plan = { id: "staff", name: "Staff", amount: 100, every: { unit: "month", count: 1 }, payments: null };
const SUB: Subscription = {
  id: "777", plan: GOLD, nextChargeDate: "2026-11-07", completedPayments: 1,
  card: { brand: "visa", last4: "1111", exp: "1029" }, email: "ada@example.com",
};

/** A server with one subscription, a portal over it, and a link. Returns the token. */
async function open(portal: object = {}) {
  s = startTestServer();
  s.gateway.subscriptions = [structuredClone(SUB)];
  s.gateway.plans = [GOLD, SILVER, HIDDEN];
  const made = await (await fetch(`${s.url}/api/portals`, json("POST", { name: "Members", plans: ["gold", "silver"], ...portal }))).json() as any;
  const link = await (await fetch(`${s.url}/api/portals/${made.id}/links`, json("POST", { subscriptionId: "777" }))).json() as any;
  return { token: link.url.split("/m/")[1] as string, portalId: made.id as string, linkId: link.id as string };
}
const get = async (token: string) => { const r = await fetch(`${s.url}/api/manage/${token}`); return { status: r.status, body: await r.json() as any }; };
const post = async (token: string, action: string, body: unknown = {}) => {
  const r = await fetch(`${s.url}/api/manage/${token}/${action}`, json("POST", body));
  return { status: r.status, body: await r.json() as any };
};

test("the page is given the subscription, the plans it may switch to, and its payments", async () => {
  const { token } = await open();
  s.gateway.charges["777"] = [{ id: "t1", date: "2026-10-07T12:00:00Z", amount: 2900, status: "paid", receiptUrl: null }];
  const { status, body } = await get(token);
  expect(status).toBe(200);
  expect(body.state).toBe("active");
  expect(body.subscription).toEqual(SUB);
  // Only the plans the portal lists, never the whole account's.
  expect(body.plans.map((p: Plan) => p.id)).toEqual(["gold", "silver"]);
  expect(body.history).toHaveLength(1);
  // Nothing of the portal's private settings or the link's token.
  expect(JSON.stringify(body)).not.toContain(token);
  expect(body.plans).not.toContainEqual(HIDDEN);
});

test("a bad token, a revoked link and a deleted portal all get the same answer", async () => {
  const { token, portalId, linkId } = await open();
  const wrong = await get("not-a-token");
  expect(wrong).toEqual({ status: 404, body: { error: "This link no longer works" } });

  await fetch(`${s.url}/api/portals/${portalId}/links/${linkId}`, { method: "DELETE" });
  expect(await get(token)).toEqual(wrong);
  expect(await post(token, "cancel")).toEqual(wrong);

  const other = await open();
  await fetch(`${s.url}/api/portals/${other.portalId}`, { method: "DELETE" });
  expect(await get(other.token)).toEqual(wrong);
});

test("switching plan tells the gateway and answers with the subscription as it now is", async () => {
  const { token } = await open();
  // The stub's transact does not change the subscription, so make the gateway's next answer the new plan.
  const before = s.calls.length;
  s.gateway.subscriptions[0]!.plan = SILVER;
  const { status, body } = await post(token, "plan", { planId: "silver" });
  expect(status).toBe(200);
  expect(s.calls[before]).toEqual({ recurring: "update_subscription", subscription_id: "777", plan_id: "silver" });
  expect(body.subscription.plan.id).toBe("silver");
});

test("a plan the portal does not list is refused, and so is one the account no longer has", async () => {
  const { token } = await open({ plans: ["gold", "silver", "gone"] });
  const before = s.calls.length;
  expect((await post(token, "plan", { planId: "staff" })).status).toBe(422);
  expect((await post(token, "plan", { planId: "gone" })).status).toBe(422);
  expect((await post(token, "plan", {})).status).toBe(422);
  expect(s.calls.length).toBe(before);
});

test("each action is refused on the server when its switch is off", async () => {
  const { token } = await open({ actions: { switchPlan: false, changeCard: false, cancel: false, history: false } });
  const before = s.calls.length;
  const refusal = { status: 403, body: { error: "This isn't available for this subscription." } };
  expect(await post(token, "plan", { planId: "silver" })).toEqual(refusal);
  expect(await post(token, "card", { number: "4111111111111111", expMonth: "10", expYear: "29" })).toEqual(refusal);
  expect(await post(token, "cancel")).toEqual(refusal);
  expect(s.calls.length).toBe(before);
  const { body } = await get(token);
  expect(body.plans).toEqual([]);
  expect(body.history).toEqual([]);
});

test("a new card goes to the gateway and nowhere else", async () => {
  const { token, portalId } = await open();
  const logged: string[] = [];
  const spies = (["log", "error", "warn", "info"] as const).map((m) => spyOn(console, m).mockImplementation((...a: unknown[]) => { logged.push(a.join(" ")); }));
  const before = s.calls.length;
  const { status, body } = await post(token, "card", { number: "5431 1111 1111 1111", expMonth: "11", expYear: "30" });
  spies.forEach((spy) => spy.mockRestore());
  expect(status).toBe(200);
  expect(s.calls[before]).toEqual({ recurring: "update_subscription", subscription_id: "777", ccnumber: "5431111111111111", ccexp: "1130" });
  // Not echoed back, not logged, not stored.
  expect(JSON.stringify(body)).not.toContain("5431111111111111");
  expect(logged.join("\n")).not.toContain("5431111111111111");
  const dump = JSON.stringify(s.db.listLinks(portalId)) + JSON.stringify(s.db.listPortals("local"));
  expect(dump).not.toContain("5431111111111111");
});

test("a card that fails its check never reaches the gateway, and a refusal from the gateway is passed on", async () => {
  const { token } = await open();
  const before = s.calls.length;
  const bad = await post(token, "card", { number: "4111111111111112", expMonth: "10", expYear: "29" });
  expect(bad).toEqual({ status: 422, body: { errors: [{ field: "number", message: "Enter a valid card number" }] } });
  expect(s.calls.length).toBe(before);

  s.stop();
  const gateway = stubGateway([{ status: "declined", code: "300", text: "Invalid Credit Card Number REFID:1" }]);
  gateway.subscriptions = [structuredClone(SUB)];
  s = startTestServer({ gateway });
  const made = await (await fetch(`${s.url}/api/portals`, json("POST", { name: "Members" }))).json() as any;
  const link = await (await fetch(`${s.url}/api/portals/${made.id}/links`, json("POST", { subscriptionId: "777" }))).json() as any;
  const answer = await post(link.url.split("/m/")[1], "card", { number: "4111111111111111", expMonth: "10", expYear: "29" });
  expect(answer).toEqual({ status: 422, body: { errors: [{ field: "number", message: "This card could not be saved. Check the details and try again." }] } });
});

test("cancelling deletes the subscription and the page then says when the plan runs to", async () => {
  const { token } = await open();
  const before = s.calls.length;
  const { status, body } = await post(token, "cancel");
  expect(s.calls[before]).toEqual({ recurring: "delete_subscription", subscription_id: "777" });
  expect(status).toBe(200);
  expect(body).toMatchObject({ state: "ended", ended: { planName: "Gold", amount: 2900, every: { unit: "month", count: 1 }, paidThrough: "2026-11-07" } });

  s.gateway.subscriptions = [];
  expect((await get(token)).body).toMatchObject({ state: "ended", ended: { paidThrough: "2026-11-07" } });
  // Nothing more can be done to it.
  expect((await post(token, "plan", { planId: "silver" })).status).toBe(409);
});

test("a subscription that ended somewhere else shows as ended, and actions on it are refused", async () => {
  const { token } = await open();
  s.gateway.subscriptions = [];
  expect((await get(token)).body).toMatchObject({ state: "ended", ended: null });
  const before = s.calls.length;
  expect(await post(token, "cancel")).toEqual({ status: 409, body: { error: "This subscription has ended." } });
  expect(s.calls.length).toBe(before);
});

test("the page still loads when only the payments cannot be read, and not at all when the gateway is down", async () => {
  const { token } = await open();
  s.gateway.chargesDown = true;
  const partial = await get(token);
  expect(partial.status).toBe(200);
  expect(partial.body.history).toBeNull();

  s.gateway.subscriptionsDown = true;
  expect(await get(token)).toEqual({ status: 502, body: { error: "We can't reach the payment system right now. Try again in a moment." } });
});

test("a subscriber is slowed down after too many requests", async () => {
  const { token } = await open();
  let last = 200;
  for (let i = 0; i < 31; i++) last = (await fetch(`${s.url}/api/manage/${token}`)).status;
  expect(last).toBe(429);
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `bun test tests/manage.test.ts`
Expected: FAIL with 404s from the catch-all.

- [ ] **Step 3: Write `src/server/manage.ts`**

```ts
import { z } from "zod";
import { checkCard } from "../shared/card";
import type { Charge, Ended, PublicPortal, Subscription } from "../shared/portal";
import type { Db, LinkRow, PortalRow } from "./db";
import { GatewayUnreachable, type Gateway } from "./gateway";
import type { Keys } from "./env";
import type { Links } from "./portalLinks";

/*
  What a subscriber can do with the link they hold. Every handler starts from the token alone: it finds the
  link, the portal the link belongs to, and the keys of the workspace that owns the portal. The subscription
  is read from the gateway each time, so the page never shows a plan or a card that has since changed.
*/

export const LINK_GONE = "This link no longer works";
const ENDED = "This subscription has ended.";
const NOT_OFFERED = "This isn't available for this subscription.";
const UNREACHABLE = "We can't reach the payment system right now. Try again in a moment.";

type Answer = { status: number; body: unknown };
const refuse = (status: number, error: string): Answer => ({ status, body: { error } });
const invalid = (field: string, message: string): Answer => ({ status: 422, body: { errors: [{ field, message }] } });

type ManageDeps = {
  db: Db; gateway: Gateway; links: Links;
  keysOf: (workspaceId: string, mode: "test" | "live") => Keys | null;
  now: () => number;
};
type Found = { link: LinkRow; portal: PortalRow; keys: Keys };

const planSchema = z.object({ planId: z.string().trim().min(1).max(64) });
const cardSchema = z.object({ number: z.string().max(40), expMonth: z.string().max(4), expYear: z.string().max(4) });

export function createManage({ db, gateway, links, keysOf, now }: ManageDeps) {
  /** The link, its portal and the keys to act with. Null for anything that should look like no link at all. */
  function find(token: string): Found | null {
    const link = links.open(token);
    const portal = link ? db.getPortal(link.portalId) : null;
    const keys = portal ? keysOf(portal.workspaceId, portal.config.mode) : null;
    return link && portal && keys ? { link, portal, keys } : null;
  }

  const shell = ({ config }: PortalRow) =>
    ({ name: config.name, mode: config.mode, actions: config.actions, content: config.content, branding: config.branding });

  /** The payments to show: the gateway's for this subscription, and the first one when this app took it. */
  async function history({ link, portal, keys }: Found): Promise<Charge[] | null> {
    if (!portal.config.actions.history) return [];
    let charges: Charge[];
    try {
      charges = await gateway.listCharges(keys.securityKey, link.subscriptionId);
    } catch (e) {
      if (!(e instanceof GatewayUnreachable)) throw e;
      return null;
    }
    // The first payment of a subscription started on a checkout page is a sale made before the subscription
    // existed, so the gateway does not list it under the subscription. This app has its own record of it.
    const first = link.paymentId ? db.getPayment(link.paymentId) : null;
    if (first?.status === "paid" && !charges.some((c) => c.id === first.transactionId))
      charges = [...charges, {
        id: first.transactionId ?? first.id, date: first.createdAt, amount: first.amount, status: "paid",
        receiptUrl: `/c/${first.checkoutId}/success?payment=${first.id}`,
      }];
    return charges.sort((a, b) => b.date.localeCompare(a.date));
  }

  async function view(found: Found, known?: Subscription | null): Promise<PublicPortal> {
    const { link, portal, keys } = found;
    const ended = (): PublicPortal => ({ ...shell(portal), state: "ended", ended: link.ended });
    if (link.ended) return ended();
    const subscription = known !== undefined ? known : await gateway.getSubscription(keys.securityKey, link.subscriptionId);
    if (!subscription) return ended();
    const offered = portal.config.actions.switchPlan ? portal.config.plans : [];
    const [plans, charges] = await Promise.all([
      offered.length ? gateway.listPlans(keys.securityKey) : Promise.resolve([]),
      history(found),
    ]);
    return {
      ...shell(portal), state: "active", subscription,
      // In the portal's own order, and only those the account still has.
      plans: offered.flatMap((id) => plans.filter((p) => p.id === id)),
      history: charges,
    };
  }

  /** Runs an action that needs a live subscription, turning the gateway being out of reach into one answer. */
  async function act(token: string, allowed: (p: PortalRow) => boolean, work: (found: Found, sub: Subscription) => Promise<Answer>): Promise<Answer> {
    const found = find(token);
    if (!found) return refuse(404, LINK_GONE);
    if (!allowed(found.portal)) return refuse(403, NOT_OFFERED);
    if (found.link.ended) return refuse(409, ENDED);
    try {
      const sub = await gateway.getSubscription(found.keys.securityKey, found.link.subscriptionId);
      return sub ? await work(found, sub) : refuse(409, ENDED);
    } catch (e) {
      if (!(e instanceof GatewayUnreachable)) throw e;
      return refuse(502, UNREACHABLE);
    }
  }

  return {
    /** The key a caller is rate limited under: the link when the token opens one, so guesses share one bucket. */
    limitKey: (token: string) => links.open(token)?.id ?? "unknown",

    async get(token: string): Promise<Answer> {
      const found = find(token);
      if (!found) return refuse(404, LINK_GONE);
      try {
        return { status: 200, body: await view(found) };
      } catch (e) {
        if (!(e instanceof GatewayUnreachable)) throw e;
        return refuse(502, UNREACHABLE);
      }
    },

    switchPlan: (token: string, body: unknown) => act(token, (p) => p.config.actions.switchPlan, async (found, sub) => {
      const parsed = planSchema.safeParse(body);
      const planId = parsed.success ? parsed.data.planId : "";
      // Only a plan the portal lists and the account still has. The subscriber's own plan is no change.
      if (!found.portal.config.plans.includes(planId) || planId === sub.plan.id) return invalid("planId", "Choose one of the plans offered");
      if (!(await gateway.listPlans(found.keys.securityKey)).some((p) => p.id === planId)) return invalid("planId", "This plan is no longer offered");
      const r = await gateway.transact(found.keys.securityKey, { recurring: "update_subscription", subscription_id: sub.id, plan_id: planId });
      if (r.status !== "approved") return invalid("planId", "The plan could not be changed. Try again in a moment.");
      return { status: 200, body: await view(found) };
    }),

    changeCard: (token: string, body: unknown) => act(token, (p) => p.config.actions.changeCard, async (found, sub) => {
      const parsed = cardSchema.safeParse(body);
      if (!parsed.success) return invalid("number", "Enter a valid card number");
      const card = checkCard(parsed.data, new Date(now()));
      if (!card.ok) return { status: 422, body: { errors: card.errors } };
      // The number goes to the gateway and nowhere else: it is not stored, logged or sent back. The gateway's
      // own wording is not passed on either, since it can quote what it was sent.
      const r = await gateway.transact(found.keys.securityKey, { recurring: "update_subscription", subscription_id: sub.id, ccnumber: card.ccnumber, ccexp: card.ccexp });
      if (r.status !== "approved") return invalid("number", "This card could not be saved. Check the details and try again.");
      return { status: 200, body: await view(found) };
    }),

    cancel: (token: string) => act(token, (p) => p.config.actions.cancel, async (found, sub) => {
      const ended: Ended = {
        at: new Date(now()).toISOString(), planName: sub.plan.name, amount: sub.plan.amount, every: sub.plan.every, paidThrough: sub.nextChargeDate,
      };
      const r = await gateway.transact(found.keys.securityKey, { recurring: "delete_subscription", subscription_id: sub.id });
      if (r.status !== "approved") return refuse(502, "The subscription could not be cancelled. Try again in a moment.");
      // Saved only once the gateway has deleted it: from here the gateway knows nothing of this subscription.
      db.endLink(found.link.id, ended);
      return { status: 200, body: { ...shell(found.portal), state: "ended", ended } satisfies PublicPortal };
    }),
  };
}
```

- [ ] **Step 4: Mount the routes in `src/server/app.ts`**

Export `export const MANAGE_PER_MINUTE = 30;`. Add `manage?: RateLimiter` to `Deps.limits`. In `createRoutes`:

```ts
  const manageLimit = limits.manage ?? createRateLimiter({ limit: MANAGE_PER_MINUTE, windowMs: 60_000, now });
  const manage = createManage({ db, gateway, links, keysOf, now });
  /** A subscriber route: limited per link and address, and guesses at tokens share one bucket per address. */
  const subscriber = (run: (token: string, body: unknown) => Promise<{ status: number; body: unknown }>, reads = true) =>
    async (req: Req, server: Peer) => {
      const token = req.params.token!;
      if (!manageLimit.allow(`${manage.limitKey(token)}|${clientAddress(req, server) ?? "unknown"}`))
        return Response.json({ error: TOO_MANY }, { status: 429 });
      let value: unknown = {};
      if (reads) {
        const body = await readJson(req);
        if (!body.ok) return Response.json({ error: "Invalid JSON" }, { status: 400 });
        value = body.value;
      }
      const answer = await run(token, value);
      return Response.json(answer.body, { status: answer.status });
    };
```

and the routes, after the receipt route:

```ts
    // ---- Subscriber routes: open to whoever holds a subscription's private link. ----
    "/api/manage/:token": { GET: subscriber((token) => manage.get(token), false) },
    "/api/manage/:token/plan": { POST: subscriber((token, body) => manage.switchPlan(token, body)) },
    "/api/manage/:token/card": { POST: subscriber((token, body) => manage.changeCard(token, body)) },
    "/api/manage/:token/cancel": { POST: subscriber((token) => manage.cancel(token), false) },
```

- [ ] **Step 5: Run everything**

Run: `bun test && bun run typecheck`
Expected: all pass. If the card test's log assertion fails, find what printed the number and remove it. Do not weaken the assertion.

- [ ] **Step 6: Commit**

```bash
git add src/server/manage.ts src/server/app.ts tests/manage.test.ts
git commit -m "Let a subscriber view, switch, re-card and cancel through their link"
```

---

### Task 6: A subscription checkout that hands out its own link

**Files:**
- Modify: `src/shared/config.ts`, `src/shared/public.ts` (`Receipt.manageUrl`), `src/server/pay.ts`, `src/server/app.ts` (validate `manage.portalId`, receipt), `src/web/merchant/dev/request.ts` and `src/web/merchant/saveState.ts` (new section key `manage`), `src/web/checkout/ReceiptPage.tsx`
- Test: add to `tests/config.test.ts`, `tests/pay.test.ts`, `tests/api.test.ts`

**Interfaces:**
- Consumes: `links.create(portalId, subscriptionId, { paymentId })`, `links.tokenFor(paymentId)`, `ownedPortal`.
- Produces: `config.manage.portalId: string | null`. `handlePay` gains a last parameter `onSubscribed?: (portalId: string, subscriptionId: string, paymentId: string) => void`. `Receipt.manageUrl: string | null` (a path, `/m/<token>`).

- [ ] **Step 1: Write the failing tests**

Add to `tests/config.test.ts`:

```ts
test("a portal can be named only on a subscription checkout", () => {
  const sub = { name: "M", charge: { type: "subscription", amount: 2900, interval: "month" }, manage: { portalId: "po_1" } };
  expect(parseConfig(sub)).toMatchObject({ ok: true, config: { manage: { portalId: "po_1" } } });
  expect(parseConfig({ name: "M", charge: { type: "fixed", amount: 100 } })).toMatchObject({ ok: true, config: { manage: { portalId: null } } });
  const fixed = parseConfig({ name: "M", charge: { type: "fixed", amount: 100 }, manage: { portalId: "po_1" } });
  expect(fixed.ok ? [] : fixed.errors).toEqual([{ field: "manage.portalId", message: "Only a subscription checkout can link to a portal" }]);
});
```

Add to `tests/api.test.ts` (it already has `s`, `json`, `stubGateway`; check how an existing test there pays a subscription and reuse its pay body helper):

```ts
test("a subscription checkout that names a portal puts a manage link on the receipt", async () => {
  const gateway = stubGateway([{ transactionId: "5001" }, { subscriptionId: "888" }]);
  s = startTestServer({ gateway });
  const portal = await (await fetch(`${s.url}/api/portals`, json("POST", { name: "Members" }))).json() as any;
  const { data } = await create({ name: "Club", charge: { type: "subscription", amount: 2900, interval: "month" }, manage: { portalId: portal.id } });
  const paid = await (await fetch(`${s.url}/api/checkouts/${data.id}/pay`, json("POST", payBody(data.config)))).json() as any;
  expect(paid.status).toBe("paid");
  const receipt = await (await fetch(`${s.url}/api/payments/${paid.paymentId}/receipt`)).json() as any;
  expect(receipt.manageUrl).toMatch(/^\/m\/[A-Za-z0-9_-]{43}$/);

  // The link opens that subscription, and its history has the first payment with its receipt.
  gateway.subscriptions = [{ id: "888", plan: { id: "x", name: "", amount: 2900, every: { unit: "month", count: 1 }, payments: null }, nextChargeDate: "2026-11-08", completedPayments: 0, card: { brand: "visa", last4: "1111", exp: "1029" }, email: null }];
  const page = await (await fetch(`${s.url}/api/manage/${receipt.manageUrl.slice(3)}`)).json() as any;
  expect(page.state).toBe("active");
  expect(page.history).toEqual([expect.objectContaining({ id: "5001", amount: 2900, status: "paid", receiptUrl: `/c/${data.id}/success?payment=${paid.paymentId}` })]);
});

test("a checkout cannot name a portal from another mode or one that does not exist", async () => {
  s = startTestServer();
  const sub = { name: "Club", charge: { type: "subscription", amount: 2900, interval: "month" } };
  const missing = await create({ ...sub, manage: { portalId: "po_nope" } });
  expect(missing.res.status).toBe(422);
  expect(missing.data.errors).toEqual([{ field: "manage.portalId", message: "Choose one of your portals" }]);
});

test("a receipt for a one-time payment has no manage link", async () => {
  s = startTestServer();
  const { data } = await create();
  const paid = await (await fetch(`${s.url}/api/checkouts/${data.id}/pay`, json("POST", payBody(data.config)))).json() as any;
  expect((await (await fetch(`${s.url}/api/payments/${paid.paymentId}/receipt`)).json() as any).manageUrl).toBeNull();
});
```

`payBody` here stands for the helper `tests/helpers.ts` already exports for building a pay body (the function documented there as "A pay body as the page sends it"). Use its real name and signature.

- [ ] **Step 2: Run them and see them fail**

Run: `bun test tests/config.test.ts tests/api.test.ts`
Expected: FAIL on the new tests.

- [ ] **Step 3: Add the setting**

In `src/shared/config.ts`, in `checkoutConfigSchema` after `receipt`:

```ts
  /** The subscription portal this checkout's subscribers manage their subscription in, when it has one. */
  manage: z.object({ portalId: z.string().trim().max(40).nullable().default(null) }).default({}),
```

and in `superRefine`:

```ts
  if (c.manage.portalId && c.charge.type !== "subscription")
    issue(["manage", "portalId"], "Only a subscription checkout can link to a portal");
```

In `src/web/merchant/saveState.ts` add `manage: "after"` to the map that already has `wallets: "payment"`, and in `src/web/merchant/dev/request.ts` add `"manage"` to the list of sections that already includes `"wallets"`.

- [ ] **Step 4: Check the portal belongs to the caller**

In `src/server/app.ts`, add next to `completed`:

```ts
  /** A checkout may name only a portal of its own workspace and mode. Returns the refusal, or null when it may. */
  const portalRefusal = (config: CheckoutConfig, workspace: string): Response | null => {
    const id = config.manage.portalId;
    if (!id) return null;
    const portal = ownedPortal(workspace, id);
    return portal && portal.config.mode === config.mode ? null
      : Response.json({ errors: [{ field: "manage.portalId", message: "Choose one of your portals" }] }, { status: 422 });
  };
```

Call it in both `POST /api/checkouts` and `PATCH /api/checkouts/:id`, straight after `parseConfig` succeeds: `const refused = portalRefusal(parsed.config, workspace); if (refused) return refused;`.

- [ ] **Step 5: Make the link when the subscription is made**

In `src/server/pay.ts`, add the optional last parameter to `handlePay` and call it where the subscription ID is recorded (the line `if (sub.status === "approved") patch.subscriptionId = sub.subscriptionId;`):

```ts
        if (sub.status === "approved") {
          patch.subscriptionId = sub.subscriptionId;
          if (sub.subscriptionId && config.manage.portalId) onSubscribed?.(config.manage.portalId, sub.subscriptionId, paymentId);
        }
```

In `app.ts`, pass it from the pay route as the new last argument:

```ts
          // A portal deleted since the checkout was saved leaves the payment as it is, without a link.
          (portalId, subscriptionId, paymentId) => {
            if (db.getPortal(portalId)?.workspaceId === workspaceId) links.create(portalId, subscriptionId, { paymentId });
          },
```

- [ ] **Step 6: Show it on the receipt**

In `src/shared/public.ts` add to `Receipt`: `/** Where this subscriber manages their subscription, when the checkout gave them a portal. */ manageUrl: string | null;`. In the receipt route in `app.ts`, add to the `receipt` object:

```ts
          manageUrl: (() => { const token = p.subscriptionId ? links.tokenFor(p.id) : null; return token ? `/m/${token}` : null; })(),
```

In `src/web/checkout/ReceiptPage.tsx`, inside the block that shows the next payment for a subscription (`subscription && !subscription.setupFailed && nextPayment`), after that row, add:

```tsx
            {receipt.manageUrl && (
              <p className="receipt-manage">
                <a className="receipt-link" href={receipt.manageUrl}>Manage your subscription</a>
              </p>
            )}
```

and in `src/web/styles/receipt.css` (match the file's existing scoping and tokens; `--brand` and `--space-3` are defined by the receipt's theme):

```css
.receipt-manage { margin: var(--space-3) 0 0; }
.receipt-link { color: var(--brand); font-weight: var(--weight-medium); text-underline-offset: 3px; }
```

Update any test that builds a `Receipt` literal or checks the receipt's exact keys to include `manageUrl`.

- [ ] **Step 7: Run everything**

Run: `bun test && bun run typecheck`
Expected: all pass.

- [ ] **Step 8: Commit**

```bash
git add -A src tests
git commit -m "Give a subscription checkout's subscribers their manage link on the receipt"
```

---

### Task 7: The subscriber's page

**Files:**
- Create: `src/web/manage/api.ts`, `ManagePage.tsx`, `PlanSection.tsx`, `CardSection.tsx`, `HistorySection.tsx`, `CancelSection.tsx`, `format.ts`, `src/web/styles/manage.css`
- Modify: `src/web/App.tsx` (route), the stylesheet entry that imports `checkout.css` (import `manage.css` beside it)
- Test: `tests/manageFormat.test.ts`, `tests/managePage.test.tsx`

**Interfaces:**
- Consumes: `PublicPortal`, `Plan`, `Charge`, `describeEvery`, `checkCard`, `themeVars`, `useGoogleFont`, `CardBrand`, `cardBrandName`, `formatMoney`, the `.checkout` layout classes.
- Produces: `<ManagePage portal token preview? />`, `fetchPortal(token) → PublicPortal | null`, `sendAction(token, action, body) → { ok: true; portal } | { ok: false; errors?: FieldError[]; error?: string }`, `formatDay("2026-11-07") → "7 November 2026"`, `formatExp("1029") → "10/29"`, `priceLine(plan) → "$29.00 every month"`.

- [ ] **Step 1: Write the failing tests**

`tests/manageFormat.test.ts`:

```ts
import { test, expect } from "bun:test";
import { formatDay, formatExp, planTitle, priceLine } from "../src/web/manage/format";

const plan = { id: "gold", name: "Gold", amount: 2900, every: { unit: "month" as const, count: 1 }, payments: null };

test("dates, expiry and prices read the way a person says them", () => {
  expect(formatDay("2026-11-07")).toBe("7 November 2026");
  expect(formatDay(null)).toBe("");
  expect(formatExp("1029")).toBe("10/29");
  expect(formatExp(null)).toBe("");
  expect(priceLine(plan)).toBe("$29.00 every month");
  expect(priceLine({ ...plan, amount: 10000, every: { unit: "month", count: 3 } })).toBe("$100.00 every 3 months");
});

test("a plan with no name is called a subscription", () => {
  expect(planTitle(plan)).toBe("Gold");
  expect(planTitle({ ...plan, name: "" })).toBe("Subscription");
});
```

`tests/managePage.test.tsx` (the repo's other `.test.tsx` files render with `renderToStaticMarkup`; follow `tests/noticePages.test.tsx`):

```tsx
import { test, expect } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ManagePage } from "../src/web/manage/ManagePage";
import { parsePortal, type PublicPortal } from "../src/shared/portal";

const base = (() => { const p = parsePortal({ name: "Members", content: { headline: "Northside Climbing" } }); if (!p.ok) throw new Error(); return p.config; })();
const gold = { id: "gold", name: "Gold", amount: 2900, every: { unit: "month" as const, count: 1 }, payments: null };
const active: PublicPortal = {
  name: base.name, mode: base.mode, actions: base.actions, content: base.content, branding: base.branding, state: "active",
  subscription: { id: "777", plan: gold, nextChargeDate: "2026-11-07", completedPayments: 1, card: { brand: "visa", last4: "1111", exp: "1029" }, email: null },
  plans: [gold, { ...gold, id: "silver", name: "Silver", amount: 1500 }],
  history: [{ id: "t1", date: "2026-10-07T12:00:00Z", amount: 2900, status: "paid", receiptUrl: "/c/co_1/success?payment=pay_1" }],
};
const html = (portal: PublicPortal) => renderToStaticMarkup(<ManagePage portal={portal} token="tok" />);

test("an active subscription shows its plan, card, payments and a way to cancel", () => {
  const page = html(active);
  expect(page).toContain("Northside Climbing");
  expect(page).toContain("$29.00 every month");
  expect(page).toContain("Next payment 7 November 2026");
  expect(page).toContain("ending 1111");
  expect(page).toContain("Change plan");
  expect(page).toContain("Update card");
  expect(page).toContain("Cancel subscription");
  expect(page).toContain("/c/co_1/success?payment=pay_1");
  expect(page).not.toContain("—");
});

test("a section is absent when its action is off, and change plan needs somewhere to go", () => {
  const off = html({ ...active, actions: { switchPlan: true, changeCard: false, cancel: false, history: false }, plans: [gold] });
  expect(off).not.toContain("Update card");
  expect(off).not.toContain("Cancel subscription");
  expect(off).not.toContain("Billing history");
  expect(off).not.toContain("Change plan");
});

test("payments that could not be loaded say so, and none yet says that", () => {
  expect(html({ ...active, history: null })).toContain("Your payments could not be loaded right now.");
  expect(html({ ...active, history: [] })).toContain("No payments to show yet");
});

test("a cancelled subscription says when it runs to, and one that ended elsewhere says only that", () => {
  const shell = { name: base.name, mode: base.mode, actions: base.actions, content: base.content, branding: base.branding };
  const cancelled = html({ ...shell, state: "ended", ended: { at: "2026-10-08T12:00:00Z", planName: "Gold", amount: 2900, every: { unit: "month", count: 1 }, paidThrough: "2026-11-07" } });
  expect(cancelled).toContain("Your subscription is cancelled");
  expect(cancelled).toContain("You won't be charged again. Your plan runs until 7 November 2026.");
  expect(cancelled).not.toContain("Update card");
  expect(html({ ...shell, state: "ended", ended: null })).toContain("This subscription has ended.");
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `bun test tests/manageFormat.test.ts tests/managePage.test.tsx`
Expected: FAIL, cannot find module.

- [ ] **Step 3: Write `src/web/manage/format.ts`**

```ts
import { formatMoney } from "../../shared/amount";
import { describeEvery, type Plan } from "../../shared/portal";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** `2026-11-07`, or the date part of a timestamp, as "7 November 2026". Read as written, with no time zone applied. */
export function formatDay(date: string | null): string {
  const m = date?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : "";
}
/** The gateway's MMYY as MM/YY. */
export const formatExp = (exp: string | null): string => (exp && /^\d{4}$/.test(exp) ? `${exp.slice(0, 2)}/${exp.slice(2)}` : "");
export const priceLine = (plan: Pick<Plan, "amount" | "every">): string => `${formatMoney(plan.amount)} ${describeEvery(plan)}`;
/** A plan a checkout made has no name of its own. */
export const planTitle = (plan: Pick<Plan, "name">): string => plan.name || "Subscription";
```

- [ ] **Step 4: Write `src/web/manage/api.ts`**

```ts
import type { FieldError } from "../../shared/config";
import type { PublicPortal } from "../../shared/portal";

const path = (token: string) => `/api/manage/${encodeURIComponent(token)}`;

/** The portal for this link. Null when the link no longer works. Throws when it could not be asked. */
export async function fetchPortal(token: string): Promise<PublicPortal | null> {
  const res = await fetch(path(token));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`status ${res.status}`);
  return await res.json() as PublicPortal;
}

export type ActionResult = { ok: true; portal: PublicPortal } | { ok: false; errors?: FieldError[]; error: string };

/** Sends one change. A failure always carries a sentence that can be shown as it is. */
export async function sendAction(token: string, action: "plan" | "card" | "cancel", body: unknown = {}): Promise<ActionResult> {
  try {
    const res = await fetch(`${path(token)}/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({})) as { error?: string; errors?: FieldError[] };
    if (res.ok) return { ok: true, portal: data as unknown as PublicPortal };
    return { ok: false, errors: data.errors, error: data.error ?? data.errors?.[0]?.message ?? "Something went wrong. Try again in a moment." };
  } catch {
    return { ok: false, error: "We couldn't reach the server. Check your connection and try again." };
  }
}
```

- [ ] **Step 5: Write the sections**

Each section is a `checkout-section` (the class the checkout page uses for a titled group) with a heading and one optional inline panel. A section never changes the portal itself: it calls `sendAction` and hands the fresh portal up through `onChange`.

`PlanSection.tsx`:

```tsx
import { useId, useState } from "react";
import type { Plan, PublicPortal } from "../../shared/portal";
import { sendAction } from "./api";
import { formatDay, planTitle, priceLine } from "./format";

type Active = Extract<PublicPortal, { state: "active" }>;

export function PlanSection({ portal, token, preview, onChange }: { portal: Active; token: string; preview?: boolean; onChange: (p: PublicPortal) => void }) {
  const { subscription } = portal;
  const others = portal.plans.filter((p) => p.id !== subscription.plan.id);
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ids = useId();
  const next = formatDay(subscription.nextChargeDate);

  const confirm = async () => {
    if (!chosen || preview) return;
    setBusy(true); setError(null);
    const r = await sendAction(token, "plan", { planId: chosen.id });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setOpen(false); setChosen(null); onChange(r.portal);
  };

  return (
    <section className="checkout-section manage-section" aria-labelledby={`${ids}-title`}>
      <h2 className="checkout-section-title" id={`${ids}-title`}>Your plan</h2>
      <div className="manage-row">
        <div>
          <p className="manage-strong">{planTitle(subscription.plan)}</p>
          <p className="manage-detail">{priceLine(subscription.plan)}</p>
          {next && <p className="manage-detail">Next payment {next}</p>}
        </div>
        {portal.actions.switchPlan && others.length > 0 && !open && (
          <button type="button" className="manage-button" onClick={() => setOpen(true)}>Change plan</button>
        )}
      </div>
      {open && (
        <div className="manage-panel">
          <div className="manage-choices" role="radiogroup" aria-label="Plans">
            {others.map((p) => (
              <label className="manage-choice" key={p.id} data-chosen={chosen?.id === p.id ? "" : undefined}>
                <input type="radio" name={`${ids}-plan`} checked={chosen?.id === p.id} onChange={() => { setChosen(p); setError(null); }} disabled={busy} />
                <span className="manage-strong">{planTitle(p)}</span>
                <span className="manage-detail">{priceLine(p)}</span>
              </label>
            ))}
          </div>
          {chosen && <p className="manage-note">{next ? `From ${next} you'll pay ${priceLine(chosen)}.` : `You'll pay ${priceLine(chosen)} from your next payment.`}</p>}
          {error && <p className="manage-error" role="alert">{error}</p>}
          <div className="manage-actions">
            <button type="button" className="manage-button manage-button-primary" disabled={!chosen || busy} onClick={confirm}>{busy ? "Changing plan" : "Confirm change"}</button>
            <button type="button" className="manage-button" disabled={busy} onClick={() => { setOpen(false); setChosen(null); setError(null); }}>Keep my plan</button>
          </div>
        </div>
      )}
    </section>
  );
}
```

`CardSection.tsx`:

```tsx
import { useId, useState } from "react";
import { checkCard } from "../../shared/card";
import type { PublicPortal } from "../../shared/portal";
import { CardBrand, cardBrandName } from "../checkout/CardBrand";
import { sendAction } from "./api";
import { formatExp } from "./format";

type Active = Extract<PublicPortal, { state: "active" }>;

/** "MM / YY" as it is typed: digits only, with the slash put in after the month. */
const shapeExp = (text: string): string => {
  const d = text.replace(/\D/g, "").slice(0, 4);
  return d.length > 2 ? `${d.slice(0, 2)} / ${d.slice(2)}` : d;
};
/** A card number in groups of four, as people read it off the card. */
const shapeNumber = (text: string): string => text.replace(/\D/g, "").slice(0, 19).replace(/(.{4})(?=.)/g, "$1 ");

export function CardSection({ portal, token, preview, onChange }: { portal: Active; token: string; preview?: boolean; onChange: (p: PublicPortal) => void }) {
  const { card } = portal.subscription;
  const [open, setOpen] = useState(false);
  const [number, setNumber] = useState("");
  const [exp, setExp] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const ids = useId();
  const close = () => { setOpen(false); setNumber(""); setExp(""); setErrors({}); };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (preview) return;
    const [expMonth = "", expYear = ""] = exp.split("/").map((p) => p.trim());
    const input = { number, expMonth, expYear };
    const checked = checkCard(input, new Date());
    if (!checked.ok) { setErrors(Object.fromEntries(checked.errors.map((e) => [e.field, e.message]))); return; }
    setBusy(true); setErrors({});
    const r = await sendAction(token, "card", input);
    setBusy(false);
    if (!r.ok) { setErrors(r.errors?.length ? Object.fromEntries(r.errors.map((e) => [e.field, e.message])) : { form: r.error }); return; }
    // The number is dropped from the page as soon as it has been sent.
    close(); onChange(r.portal);
  };

  return (
    <section className="checkout-section manage-section" aria-labelledby={`${ids}-title`}>
      <h2 className="checkout-section-title" id={`${ids}-title`}>Payment method</h2>
      <div className="manage-row">
        <p className="manage-card">
          <CardBrand brand={card.brand} />
          <span>{card.last4 ? `${cardBrandName(card.brand)} ending ${card.last4}` : "No card on file"}{card.exp ? `, expires ${formatExp(card.exp)}` : ""}</span>
        </p>
        {portal.actions.changeCard && !open && <button type="button" className="manage-button" onClick={() => setOpen(true)}>Update card</button>}
      </div>
      {open && (
        <form className="manage-panel" onSubmit={save} noValidate>
          <div className="manage-fields">
            <label className="manage-field">
              <span className="manage-label">Card number</span>
              <input className="control" inputMode="numeric" autoComplete="cc-number" placeholder="1234 1234 1234 1234" value={number}
                onChange={(e) => setNumber(shapeNumber(e.target.value))} disabled={busy} aria-invalid={errors.number ? true : undefined} aria-describedby={errors.number ? `${ids}-number` : undefined} />
              {errors.number && <span className="manage-error" id={`${ids}-number`}>{errors.number}</span>}
            </label>
            <label className="manage-field manage-field-short">
              <span className="manage-label">Expiry</span>
              <input className="control" inputMode="numeric" autoComplete="cc-exp" placeholder="MM / YY" value={exp}
                onChange={(e) => setExp(shapeExp(e.target.value))} disabled={busy} aria-invalid={errors.exp ? true : undefined} aria-describedby={errors.exp ? `${ids}-exp` : undefined} />
              {errors.exp && <span className="manage-error" id={`${ids}-exp`}>{errors.exp}</span>}
            </label>
          </div>
          <p className="manage-note">Your card is not charged now. It will be used from your next payment.</p>
          {errors.form && <p className="manage-error" role="alert">{errors.form}</p>}
          <div className="manage-actions">
            <button type="submit" className="manage-button manage-button-primary" disabled={busy}>{busy ? "Saving card" : "Save card"}</button>
            <button type="button" className="manage-button" disabled={busy} onClick={close}>Keep current card</button>
          </div>
        </form>
      )}
    </section>
  );
}
```

`HistorySection.tsx`:

```tsx
import { useId } from "react";
import { formatMoney } from "../../shared/amount";
import type { Charge } from "../../shared/portal";
import { formatDay } from "./format";

const STATUS: Record<Charge["status"], string> = { paid: "Paid", declined: "Declined", refunded: "Refunded" };

export function HistorySection({ history }: { history: Charge[] | null }) {
  const ids = useId();
  return (
    <section className="checkout-section manage-section" aria-labelledby={`${ids}-title`}>
      <h2 className="checkout-section-title" id={`${ids}-title`}>Billing history</h2>
      {history === null ? <p className="manage-detail">Your payments could not be loaded right now.</p>
        : history.length === 0 ? <p className="manage-detail">No payments to show yet</p>
        : (
          <ul className="manage-history">
            {history.map((c) => (
              <li className="manage-history-row" key={c.id}>
                <span>{formatDay(c.date)}</span>
                <span className="manage-figure">{formatMoney(c.amount)}</span>
                <span className="manage-status" data-status={c.status}>{STATUS[c.status]}</span>
                {c.receiptUrl ? <a className="manage-link" href={c.receiptUrl}>Receipt</a> : <span />}
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}
```

`CancelSection.tsx`:

```tsx
import { useState } from "react";
import type { PublicPortal } from "../../shared/portal";
import { sendAction } from "./api";
import { formatDay } from "./format";

type Active = Extract<PublicPortal, { state: "active" }>;

export function CancelSection({ portal, token, preview, onChange }: { portal: Active; token: string; preview?: boolean; onChange: (p: PublicPortal) => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const until = formatDay(portal.subscription.nextChargeDate);

  const cancel = async () => {
    if (preview) return;
    setBusy(true); setError(null);
    const r = await sendAction(token, "cancel");
    setBusy(false);
    if (r.ok) onChange(r.portal); else setError(r.error);
  };

  if (!asking) return <p className="manage-cancel"><button type="button" className="manage-quiet" onClick={() => setAsking(true)}>Cancel subscription</button></p>;
  return (
    <section className="manage-panel manage-confirm" role="group" aria-label="Cancel subscription">
      <p className="manage-strong">Cancel your subscription?</p>
      <p className="manage-detail">You won't be charged again.{until ? ` Your plan runs until ${until}.` : ""} This can't be undone.</p>
      {error && <p className="manage-error" role="alert">{error}</p>}
      <div className="manage-actions">
        <button type="button" className="manage-button manage-button-danger" disabled={busy} onClick={cancel}>{busy ? "Cancelling" : "Cancel subscription"}</button>
        <button type="button" className="manage-button" disabled={busy} onClick={() => { setAsking(false); setError(null); }}>Keep subscription</button>
      </div>
    </section>
  );
}
```

- [ ] **Step 6: Write `src/web/manage/ManagePage.tsx`**

The root carries both `checkout` and `manage`, so the checkout's layouts, theme variables and summary panel apply as they are.

```tsx
import { useEffect, useState, type CSSProperties } from "react";
import type { PublicPortal } from "../../shared/portal";
import { themeVars } from "../checkout/theme";
import { useGoogleFont } from "../checkout/useGoogleFont";
import { CancelSection } from "./CancelSection";
import { CardSection } from "./CardSection";
import { formatDay, planTitle, priceLine } from "./format";
import { HistorySection } from "./HistorySection";
import { PlanSection } from "./PlanSection";

type Props = {
  portal: PublicPortal;
  token: string;
  /** In the builder: the page as a subscriber sees it, where nothing is sent. */
  preview?: boolean;
};

export function ManagePage({ portal: given, token, preview }: Props) {
  const [portal, setPortal] = useState(given);
  // The builder hands a new portal on every edit.
  useEffect(() => setPortal(given), [given]);
  const { branding, content } = portal;
  useGoogleFont(branding.font);
  useEffect(() => { if (!preview) document.title = content.headline || portal.name; }, [preview, content.headline, portal.name]);

  const active = portal.state === "active" ? portal : null;
  const next = active ? formatDay(active.subscription.nextChargeDate) : "";

  return (
    <div className="checkout manage" data-layout={branding.layout} data-theme={branding.theme} data-corners={branding.corners} style={themeVars(branding) as CSSProperties}>
      {portal.mode === "test" && <div className="test-ribbon">Test mode</div>}
      <div className="checkout-frame">
        <aside className="checkout-summary">
          <div className="checkout-summary-inner">
            <header className="checkout-identity">
              {branding.logo && <img className="checkout-logo" src={branding.logo} alt="" />}
              {content.headline && <h1 className="checkout-headline">{content.headline}</h1>}
            </header>
            {content.description && <p className="checkout-description">{content.description}</p>}
            {active && (
              <div className="manage-summary">
                <p className="manage-summary-plan">{planTitle(active.subscription.plan)}</p>
                <p className="manage-summary-price">{priceLine(active.subscription.plan)}</p>
                {next && <p className="manage-summary-next">Next payment {next}</p>}
              </div>
            )}
            {content.returnUrl && (
              <p className="manage-return">
                <a href={content.returnUrl} onClick={preview ? (e) => e.preventDefault() : undefined}>← {content.returnLabel || "Back"}</a>
              </p>
            )}
          </div>
        </aside>
        <main className="checkout-form">
          <div className="checkout-form-inner">
            {active ? (
              <>
                <PlanSection portal={active} token={token} preview={preview} onChange={setPortal} />
                <CardSection portal={active} token={token} preview={preview} onChange={setPortal} />
                {active.actions.history && <HistorySection history={active.history} />}
                {active.actions.cancel && <CancelSection portal={active} token={token} preview={preview} onChange={setPortal} />}
              </>
            ) : portal.ended ? (
              <section className="manage-ended" role="status">
                <h2 className="manage-ended-title">Your subscription is cancelled</h2>
                <p className="manage-detail">
                  You won't be charged again.{portal.ended.paidThrough ? ` Your plan runs until ${formatDay(portal.ended.paidThrough)}.` : ""}
                </p>
              </section>
            ) : (
              <section className="manage-ended" role="status">
                <h2 className="manage-ended-title">This subscription has ended.</h2>
                <p className="manage-detail">There is nothing left to manage here.</p>
              </section>
            )}
            <footer className="checkout-footer"><p className="checkout-powered">Powered by <strong>NMI</strong></p></footer>
          </div>
        </main>
      </div>
    </div>
  );
}
```

Before finishing this step, open `src/web/checkout/CheckoutPage.tsx` at its root `<div className="checkout"` and copy the exact data attributes it sets (the ones after `data-layout`), and check `useGoogleFont`'s real signature. Use what is there. `CardSection` shows only when the portal allows it or there is a card to show: wrap it as `{(active.actions.changeCard || active.subscription.card.last4) && <CardSection … />}`.

- [ ] **Step 7: Write `src/web/styles/manage.css`**

Scope every rule with `:where(.manage)`, and use the tokens the checkout already defines (`--text`, `--muted`, `--border`, `--brand`, `--brand-text`, `--danger`, `--field-bg`, `--radius`, `--space-*`, `--control-height`, `--weight-medium`, `--duration-fast`, `--ease-out`). Read `tokens.css` and section 9 of `checkout.css` first and reuse names exactly.

```css
/* The subscriber's page. It sits inside .checkout, which gives it the layout, the theme and the summary panel. */
:where(.manage) .manage-section { display: grid; gap: var(--space-3); }
:where(.manage) .manage-row { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-4); }
:where(.manage) .manage-strong { margin: 0; font-weight: var(--weight-medium); color: var(--text); }
:where(.manage) .manage-detail, :where(.manage) .manage-note { margin: 0; color: var(--muted); }
:where(.manage) .manage-card { display: flex; align-items: center; gap: var(--space-2); margin: 0; }
:where(.manage) .manage-card .card-brand { width: 30px; height: 20px; flex: none; }

:where(.manage) .manage-button {
  flex: none; height: 36px; padding: 0 var(--space-3);
  border: 1px solid var(--border); border-radius: var(--radius); background: var(--field-bg); color: var(--text);
  font: inherit; font-weight: var(--weight-medium); cursor: pointer;
  transition: border-color var(--duration-fast) var(--ease-out), background-color var(--duration-fast) var(--ease-out);
}
:where(.manage) .manage-button:hover:not(:disabled) { border-color: var(--field-border-hover); }
:where(.manage) .manage-button:focus-visible { outline: 3px solid var(--focus-ring); outline-offset: 0; border-color: var(--brand); }
:where(.manage) .manage-button:disabled { opacity: 0.6; cursor: default; }
:where(.manage) .manage-button-primary { border-color: var(--brand); background: var(--brand); color: var(--brand-text); }
:where(.manage) .manage-button-danger { border-color: var(--danger); background: var(--danger); color: #fff; }

:where(.manage) .manage-panel {
  display: grid; gap: var(--space-3); padding: var(--space-4);
  border: 1px solid var(--border); border-radius: var(--radius); background: color-mix(in srgb, var(--text) 3%, transparent);
}
:where(.manage) .manage-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
:where(.manage) .manage-error { margin: 0; color: var(--danger); font-size: var(--text-sm); }

:where(.manage) .manage-choices { display: grid; gap: var(--space-2); }
:where(.manage) .manage-choice {
  display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: var(--space-3);
  padding: var(--space-3); border: 1px solid var(--border); border-radius: var(--radius); background: var(--field-bg); cursor: pointer;
}
:where(.manage) .manage-choice[data-chosen] { border-color: var(--brand); box-shadow: 0 0 0 1px var(--brand); }
:where(.manage) .manage-choice input { accent-color: var(--brand); }

:where(.manage) .manage-fields { display: grid; grid-template-columns: minmax(0, 1fr) 8rem; gap: var(--space-3); align-items: start; }
:where(.manage) .manage-field { display: grid; gap: var(--space-1); }
:where(.manage) .manage-label { font-size: var(--text-sm); font-weight: var(--weight-medium); }

:where(.manage) .manage-history { display: grid; margin: 0; padding: 0; list-style: none; }
:where(.manage) .manage-history-row {
  display: grid; grid-template-columns: minmax(0, 1fr) auto 5.5rem 4rem; align-items: baseline; gap: var(--space-3);
  padding: var(--space-2) 0; border-top: 1px solid var(--border);
}
:where(.manage) .manage-history-row:first-child { border-top: 0; }
:where(.manage) .manage-figure { font-variant-numeric: tabular-nums; }
:where(.manage) .manage-status { color: var(--muted); }
:where(.manage) .manage-status[data-status="declined"] { color: var(--danger); }
:where(.manage) .manage-link { color: var(--brand); text-underline-offset: 3px; }

:where(.manage) .manage-cancel { margin: var(--space-2) 0 0; }
:where(.manage) .manage-quiet { padding: 0; border: 0; background: none; color: var(--muted); font: inherit; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
:where(.manage) .manage-quiet:hover { color: var(--danger); }

:where(.manage) .manage-summary { display: grid; gap: var(--space-1); margin-top: var(--space-5); }
:where(.manage) .manage-summary-plan { margin: 0; opacity: 0.85; }
:where(.manage) .manage-summary-price { margin: 0; font-size: var(--text-2xl); font-weight: var(--weight-semibold); letter-spacing: -0.01em; }
:where(.manage) .manage-summary-next { margin: 0; opacity: 0.85; }
:where(.manage) .manage-return { margin: var(--space-6) 0 0; }
:where(.manage) .manage-return a { color: inherit; text-underline-offset: 3px; }

:where(.manage) .manage-ended { display: grid; gap: var(--space-2); }
:where(.manage) .manage-ended-title { margin: 0; font-size: var(--text-xl); }

@media (max-width: 480px) {
  :where(.manage) .manage-row { flex-direction: column; }
  :where(.manage) .manage-fields { grid-template-columns: minmax(0, 1fr); }
  :where(.manage) .manage-history-row { grid-template-columns: minmax(0, 1fr) auto; }
}
```

If a token named above is not in `tokens.css` (for example `--text-2xl`), use the nearest one that is. Do not invent tokens.

- [ ] **Step 8: Add the route**

In `src/web/App.tsx`: add `| { name: "manage"; token: string }` to `Route`; in `matchRoute`, before the home check, `const manage = pathname.match(/^\/m\/([^/]+)\/?$/); if (manage) return { name: "manage", token: decode(manage[1]!) };`; and a `ManageRoute` shaped like `CheckoutRoute`:

```tsx
function ManageRoute({ token }: { token: string }) {
  // undefined: loading. null: the link no longer works. "failed": it could not be asked, which another try may fix.
  const [portal, setPortal] = useState<PublicPortal | null | "failed" | undefined>(undefined);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let current = true;
    setPortal(undefined);
    fetchPortal(token).then((p) => { if (current) setPortal(p); }, () => { if (current) setPortal("failed"); });
    return () => { current = false; };
  }, [token, tries]);

  if (portal === undefined) return <CheckoutSkeleton />;
  if (portal === "failed") return <LoadFailed onRetry={() => setTries((n) => n + 1)} />;
  if (portal === null) return (
    <div className="notice-page"><div className="notice">
      <h1 className="notice-title">This link no longer works</h1>
      <p className="notice-text">Contact the business you subscribed with for a new one.</p>
    </div></div>
  );
  return <ManagePage portal={portal} token={token} />;
}
```

with `case "manage": return <ManageRoute token={route.token} />;`. Match the notice markup to what `Unavailable.tsx` uses (read it and reuse its class names). `LoadFailed` says "checkout" in its copy: read it, and if it does, give it an optional `what` prop defaulting to its current wording and pass `what="your subscription"`.

- [ ] **Step 9: Run everything**

Run: `bun test && bun run typecheck`
Expected: all pass.

- [ ] **Step 10: Commit**

```bash
git add src/web tests/manageFormat.test.ts tests/managePage.test.tsx
git commit -m "Add the page a subscriber manages their subscription on"
```

---

### Task 8: Portals in the builder: list, create, edit, preview

**Files:**
- Modify: `src/web/merchant/api.ts`, `src/web/merchant/HomePage.tsx`, `src/web/merchant/Preview.tsx`, `src/web/merchant/editor/BrandingSection.tsx`, `src/web/App.tsx`, `src/web/styles/merchant.css`
- Create: `src/web/merchant/portal/usePortalEditor.ts`, `PortalPage.tsx`, `ActionsSection.tsx`, `PortalContentSection.tsx`, `samplePortal.ts`
- Test: `tests/samplePortal.test.ts`, add to `tests/merchantApi.test.ts`

**Interfaces:**
- Consumes: the Task 4 API, `ManagePage`, `Section`, `Toggle`, `TextField`, `TextArea`, `BrandingSection`, `MerchantShell`'s `NmiLogo`.
- Produces on `merchantApi`: `listPortals() → PortalSummary[]`, `createPortal(body) → PortalView`, `getPortal(id) → PortalView | null`, `patchPortal(id, patch) → { ok: true; config } | { ok: false; errors }`, `deletePortal(id)`, `listPlans(mode) → { available: boolean; plans: Plan[] }`, `listSubscriptions(mode) → { available: boolean; subscriptions: Subscription[] }`, `createLink(portalId, body) → { ok: true; link: { id; url; expiresAt } } | { ok: false; error: string }`. Types `PortalView = { id; config: PortalConfig }`, `PortalSummary = PortalView & { createdAt; updatedAt }`. `samplePortal(config, plans) → PublicPortal`. `usePortalEditor(id)` returns `{ loading, notFound, config, validConfig, update(mutator), errorFor(path), saving: "saved" | "saving" | "invalid" | "failed" }`. `Preview` gains optional `address?: string` and `children?: ReactNode`.

- [ ] **Step 1: Write the failing test**

`tests/samplePortal.test.ts`:

```ts
import { test, expect } from "bun:test";
import { parsePortal } from "../src/shared/portal";
import { samplePortal } from "../src/web/merchant/portal/samplePortal";

const config = (() => { const p = parsePortal({ name: "Members", plans: ["gold", "silver"] }); if (!p.ok) throw new Error(); return p.config; })();
const gold = { id: "gold", name: "Gold", amount: 2900, every: { unit: "month" as const, count: 1 }, payments: null };
const silver = { ...gold, id: "silver", name: "Silver", amount: 1500 };

test("the preview's subscriber is on the first plan the portal offers, with the rest to switch to", () => {
  const p = samplePortal(config, [silver, gold, { ...gold, id: "staff" }], new Date("2026-10-08T12:00:00Z"));
  if (p.state !== "active") throw new Error("expected active");
  expect(p.subscription.plan.id).toBe("gold");
  expect(p.plans.map((x) => x.id)).toEqual(["gold", "silver"]);
  expect(p.subscription.nextChargeDate).toBe("2026-11-08");
  expect(p.history).toHaveLength(2);
});

test("with no plans chosen, or none loaded yet, the preview still has a subscriber", () => {
  const empty = samplePortal({ ...config, plans: [] }, [], new Date("2026-10-08T12:00:00Z"));
  if (empty.state !== "active") throw new Error("expected active");
  expect(empty.subscription.plan.name).toBe("Monthly membership");
  expect(empty.plans).toEqual([]);
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `bun test tests/samplePortal.test.ts`
Expected: FAIL, cannot find module.

- [ ] **Step 3: Write `src/web/merchant/portal/samplePortal.ts`**

```ts
import type { Plan, PortalConfig, PublicPortal } from "../../../shared/portal";

const STAND_IN: Plan = { id: "sample", name: "Monthly membership", amount: 2900, every: { unit: "month", count: 1 }, payments: null };
const day = (d: Date) => d.toISOString().slice(0, 10);
const monthsFrom = (d: Date, n: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, d.getUTCDate(), 12));

/**
  A made-up subscriber for the builder's preview: on the first plan the portal offers (or a stand-in when it
  offers none), with a card and two payments. Nothing here comes from a real subscription.
*/
export function samplePortal(config: PortalConfig, accountPlans: Plan[], now: Date = new Date()): PublicPortal {
  const offered = config.plans.flatMap((id) => accountPlans.filter((p) => p.id === id));
  const plan = offered[0] ?? STAND_IN;
  return {
    name: config.name, mode: config.mode, actions: config.actions, content: config.content, branding: config.branding,
    state: "active",
    subscription: {
      id: "sample", plan, nextChargeDate: day(monthsFrom(now, 1)), completedPayments: 2,
      card: { brand: "visa", last4: "4242", exp: "1029" }, email: null,
    },
    plans: config.actions.switchPlan ? offered : [],
    history: config.actions.history ? [0, -1].map((n, i) => ({
      id: `sample-${i}`, date: monthsFrom(now, n).toISOString(), amount: plan.amount, status: "paid" as const, receiptUrl: null,
    })) : [],
  };
}
```

- [ ] **Step 4: Add the API client methods**

In `src/web/merchant/api.ts`, following the existing methods' use of `expectOk`, `json` and `path` (read the first three methods of `merchantApi` and match them exactly, including how `BuilderLocalOnly` and `KeysRequired` are raised):

```ts
export type PortalView = { id: string; config: PortalConfig };
export type PortalSummary = PortalView & { createdAt: string; updatedAt: string };
const portalPath = (id: string) => `/api/portals/${encodeURIComponent(id)}`;
```

and in `merchantApi`:

```ts
  async listPortals(): Promise<PortalSummary[]> {
    return ((await (await expectOk(await fetch("/api/portals"))).json()) as { portals: PortalSummary[] }).portals;
  },
  async createPortal(body: unknown): Promise<PortalView> {
    return await (await expectOk(await fetch("/api/portals", json("POST", body)))).json() as PortalView;
  },
  async getPortal(id: string): Promise<PortalView | null> {
    const res = await fetch(portalPath(id));
    return res.status === 404 ? null : await (await expectOk(res)).json() as PortalView;
  },
  async patchPortal(id: string, patch: unknown): Promise<{ ok: true; config: PortalConfig } | { ok: false; errors: FieldError[] }> {
    const res = await fetch(portalPath(id), json("PATCH", patch));
    if (res.status === 422) return { ok: false, errors: ((await res.json()) as { errors: FieldError[] }).errors };
    return { ok: true, config: ((await (await expectOk(res)).json()) as PortalView).config };
  },
  async deletePortal(id: string): Promise<void> {
    await expectOk(await fetch(portalPath(id), { method: "DELETE" }));
  },
  async listPlans(mode: Mode): Promise<{ available: boolean; plans: Plan[] }> {
    return await (await expectOk(await fetch(`/api/plans?mode=${mode}`))).json() as { available: boolean; plans: Plan[] };
  },
  async listSubscriptions(mode: Mode): Promise<{ available: boolean; subscriptions: Subscription[] }> {
    return await (await expectOk(await fetch(`/api/subscriptions?mode=${mode}`))).json() as { available: boolean; subscriptions: Subscription[] };
  },
  async createLink(portalId: string, body: { subscriptionId: string; expiresIn?: number }):
    Promise<{ ok: true; link: { id: string; url: string; expiresAt: string | null } } | { ok: false; error: string }> {
    const res = await fetch(`${portalPath(portalId)}/links`, json("POST", body));
    const data = await res.json().catch(() => ({})) as any;
    return res.ok ? { ok: true, link: data } : { ok: false, error: data.errors?.[0]?.message ?? data.error ?? "The link could not be made. Try again." };
  },
```

Import `type Plan, type PortalConfig, type Subscription` from `../../shared/portal`.

- [ ] **Step 5: Let the preview frame hold either page**

In `src/web/merchant/Preview.tsx`, add to `Props`: `/** What the address bar shows after the host. Left out, the checkout's own. */ address?: string;` and `/** The page to show in place of the checkout. */ children?: ReactNode;`. Use them: the address text becomes `{location.host}{address ?? `/c/${id}`}`, and the screen's content becomes `{children ?? <CheckoutPage key={…} checkout={checkout} preview />}`. Make `savedCard` and `surchargePercent` optional with `null` defaults so a portal need not pass them. `config` is typed `CheckoutConfig`: widen `checkout`'s `useMemo` so it is skipped when `children` is given (`children ? null : toPublicCheckout(…)`), and type `config` as `CheckoutConfig | PortalConfig` only if TypeScript requires it for the effect dependency. The simplest correct change is a second prop `watch?: unknown` used in the "more below" effect's dependency list in place of `config` when `children` is given.

- [ ] **Step 6: Let the branding section edit either object**

In `src/web/merchant/editor/BrandingSection.tsx`, replace the three `{ editor: CheckoutEditor }` prop types with a structural one, since a portal's editor has the same four members:

```ts
type Branded = { branding: CheckoutConfig["branding"] };
/** What the branding controls need of an editor: the checkout's and the portal's both fit. */
export type BrandingEditor = {
  config: Branded | null; validConfig: Branded | null;
  update: (mutator: (draft: Branded) => void) => void;
  errorFor: (path: string) => string | undefined;
};
```

`CheckoutEditor.update` takes a mutator of the whole config, which is assignable to this narrower one. If TypeScript objects to the variance, widen at the call site in `BuilderPage` with `editor as unknown as BrandingEditor` and leave a one-line comment saying why.

- [ ] **Step 7: Write `src/web/merchant/portal/usePortalEditor.ts`**

```ts
import { useCallback, useEffect, useRef, useState } from "react";
import type { FieldError } from "../../../shared/config";
import { parsePortal, type PortalConfig } from "../../../shared/portal";
import { merchantApi } from "../api";

const SAVE_AFTER_MS = 500;
export type PortalSaveState = "saved" | "saving" | "invalid" | "failed";

/**
  A portal being edited. Edits show at once and are saved a moment after the last one, the whole settings
  object each time (it is small, and the server merges what it is sent). A draft that does not pass the
  schema is kept on screen and not sent.
*/
export function usePortalEditor(id: string) {
  // undefined: loading. null: there is no such portal.
  const [config, setConfig] = useState<PortalConfig | null | undefined>(undefined);
  const [validConfig, setValidConfig] = useState<PortalConfig | null>(null);
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [saving, setSaving] = useState<PortalSaveState>("saved");
  const draft = useRef<PortalConfig | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** Counts saves, so an answer to an older one never overwrites the state of a newer one. */
  const sent = useRef(0);

  useEffect(() => {
    let current = true;
    merchantApi.getPortal(id).then(
      (p) => { if (!current) return; draft.current = p?.config ?? null; setConfig(p?.config ?? null); setValidConfig(p?.config ?? null); },
      () => { if (current) setConfig(null); },
    );
    return () => { current = false; clearTimeout(timer.current); };
  }, [id]);

  const save = useCallback(async () => {
    const body = draft.current;
    if (!body) return;
    const mine = ++sent.current;
    const r = await merchantApi.patchPortal(id, body).catch(() => null);
    if (mine !== sent.current) return;
    if (!r) setSaving("failed");
    else if (!r.ok) { setErrors(r.errors); setSaving("invalid"); }
    else setSaving("saved");
  }, [id]);

  const update = useCallback((mutator: (draft: PortalConfig) => void) => {
    if (!draft.current) return;
    const next = structuredClone(draft.current);
    mutator(next);
    draft.current = next;
    setConfig(next);
    clearTimeout(timer.current);
    const parsed = parsePortal(next);
    if (!parsed.ok) { setErrors(parsed.errors); setSaving("invalid"); return; }
    setErrors([]); setValidConfig(parsed.config); setSaving("saving");
    timer.current = setTimeout(save, SAVE_AFTER_MS);
  }, [save]);

  return {
    loading: config === undefined, notFound: config === null,
    config: config ?? null, validConfig, update, saving,
    errorFor: (path: string): string | undefined => errors.find((e) => e.field === path)?.message,
  };
}
export type PortalEditor = ReturnType<typeof usePortalEditor>;
```

- [ ] **Step 8: Write the two settings sections**

`ActionsSection.tsx`:

```tsx
import { describeEvery, type Plan } from "../../../shared/portal";
import { formatMoney } from "../../../shared/amount";
import { Toggle } from "../editor/controls";
import type { PortalEditor } from "./usePortalEditor";

/** `plans`: undefined while the account's plans load, null when they could not be read. */
export function ActionsSection({ editor, plans }: { editor: PortalEditor; plans: Plan[] | null | undefined }) {
  const config = editor.config!;
  const chosen = new Set(config.plans);
  const toggle = (id: string, on: boolean) => editor.update((draft) => {
    draft.plans = on ? [...draft.plans.filter((p) => p !== id), id] : draft.plans.filter((p) => p !== id);
  });
  return (
    <div className="ed-stack ed-switches">
      <Toggle label="Switch plans" value={config.actions.switchPlan}
        hint={config.actions.switchPlan && config.plans.length < 2 ? "Choose at least two plans below, or there is nothing to switch between." : "Subscribers can move between the plans you choose. The change starts from their next payment."}
        onChange={(on) => editor.update((d) => { d.actions.switchPlan = on; })} />
      {config.actions.switchPlan && (
        <div className="ed-plans" role="group" aria-label="Plans subscribers can switch between">
          {plans === undefined ? <p className="ed-hint">Loading your plans</p>
            : plans === null ? <p className="ed-hint">Your plans could not be loaded. Check this mode's API keys and try again.</p>
            : plans.length === 0 ? <p className="ed-hint">This account has no saved plans yet. Add them under Recurring in the gateway.</p>
            : plans.map((p) => (
              <label className="ed-plan" key={p.id}>
                <input type="checkbox" checked={chosen.has(p.id)} onChange={(e) => toggle(p.id, e.target.checked)} />
                <span className="ed-plan-name">{p.name || p.id}</span>
                <span className="ed-plan-price">{formatMoney(p.amount)} {describeEvery(p)}</span>
              </label>
            ))}
          {editor.errorFor("plans") && <p className="ed-error">{editor.errorFor("plans")}</p>}
        </div>
      )}
      <Toggle label="Update their card" value={config.actions.changeCard} hint="Subscribers can replace the card their payments are taken from."
        onChange={(on) => editor.update((d) => { d.actions.changeCard = on; })} />
      <Toggle label="See billing history" value={config.actions.history} hint="A list of their payments, with a receipt where there is one."
        onChange={(on) => editor.update((d) => { d.actions.history = on; })} />
      <Toggle label="Cancel" value={config.actions.cancel} hint="Cancelling stops future payments at once and can't be undone. They keep what they've paid for."
        onChange={(on) => editor.update((d) => { d.actions.cancel = on; })} />
    </div>
  );
}
```

`PortalContentSection.tsx`:

```tsx
import { TextArea, TextField } from "../editor/controls";
import type { PortalEditor } from "./usePortalEditor";

export function PortalContentSection({ editor }: { editor: PortalEditor }) {
  const { content } = editor.config!;
  return (
    <div className="ed-stack">
      <TextField label="Headline" value={content.headline} maxLength={80} error={editor.errorFor("content.headline")}
        onChange={(v) => editor.update((d) => { d.content.headline = v; })} />
      <TextArea label="Description" value={content.description} maxLength={300} error={editor.errorFor("content.description")}
        onChange={(v) => editor.update((d) => { d.content.description = v; })} />
      <TextField label="Link back to your site" placeholder="https://example.com/account" value={content.returnUrl ?? ""} maxLength={500}
        error={editor.errorFor("content.returnUrl")} hint="Shown on the page as a way back."
        onChange={(v) => editor.update((d) => { d.content.returnUrl = v as any; })} />
      {content.returnUrl ? (
        <TextField label="What the link says" placeholder="Back" value={content.returnLabel} maxLength={40} error={editor.errorFor("content.returnLabel")}
          onChange={(v) => editor.update((d) => { d.content.returnLabel = v; })} />
      ) : null}
    </div>
  );
}
```

The `as any` on `returnUrl` is because the draft holds the text being typed and the schema turns `""` into `null` on save. Check how `AfterSection.tsx` edits `redirects.successUrl` and do it the same way instead if it avoids the cast.

- [ ] **Step 9: Write `src/web/merchant/portal/PortalPage.tsx`**

Model it on `BuilderPage` and reuse its building blocks rather than its code: read `BuilderFrame`, `ModeSwitch`, `NameField` and `SaveState` in `BuilderPage.tsx`. Export `BuilderFrame` and `ModeSwitch` from there (add `export`) and use them here. The page is:

```tsx
import { useEffect, useState } from "react";
import type { Plan } from "../../../shared/portal";
import { ManagePage } from "../../manage/ManagePage";
import { merchantApi } from "../api";
import { BuilderFrame, ModeSwitch } from "../BuilderPage";
import { BrandingSection, type BrandingEditor } from "../editor/BrandingSection";
import { Section } from "../editor/Section";
import { Preview } from "../Preview";
import type { PreviewDevice } from "../previewFrame";
import { ActionsSection } from "./ActionsSection";
import { PortalContentSection } from "./PortalContentSection";
import { PortalDevelopers } from "./PortalDevelopers";
import { PortalLinkDialog } from "./PortalLinkDialog";
import { samplePortal } from "./samplePortal";
import { usePortalEditor } from "./usePortalEditor";

const SECTIONS = [
  { id: "actions", title: "What subscribers can do" },
  { id: "content", title: "Content" },
  { id: "branding", title: "Branding" },
] as const;
type SectionId = (typeof SECTIONS)[number]["id"];
const SAVE_TEXT = { saved: "Saved", saving: "Saving", invalid: "Fix the highlighted fields", failed: "Not saved. Check your connection." } as const;

export function PortalPage({ id }: { id: string }) {
  const editor = usePortalEditor(id);
  const [open, setOpen] = useState<SectionId>("actions");
  const [tab, setTab] = useState<"editor" | "developers">("editor");
  const [device, setDevice] = useState<PreviewDevice>("desktop");
  const [linking, setLinking] = useState(false);
  // undefined: loading. null: could not be read.
  const [plans, setPlans] = useState<Plan[] | null | undefined>(undefined);
  const mode = editor.config?.mode;

  useEffect(() => {
    if (!mode) return;
    let current = true;
    setPlans(undefined);
    merchantApi.listPlans(mode).then((r) => { if (current) setPlans(r.available ? r.plans : null); }, () => { if (current) setPlans(null); });
    return () => { current = false; };
  }, [mode]);

  // …BuilderFrame with: the name field, the save text, the device buttons, ModeSwitch, and a "Get link" button
  // that sets `linking`. Body: an <aside className="editor"> with the Editor / Developers tabs and the three
  // Sections, then <Preview device={device} id={id} address="/m/…" watch={editor.validConfig}>
  //   <ManagePage portal={samplePortal(editor.validConfig, plans ?? [])} token="preview" preview />
  // </Preview>, and <PortalLinkDialog open={linking} portalId={id} mode={mode} onClose={() => setLinking(false)} />.
}
```

Write the JSX body by following `BuilderPage`'s return statement element for element (same class names: `builder-bar`, `builder-lead`, `builder-device`, `builder-actions`, `builder-body`, `editor`, `editor-tabs`, `editor-tab`, `editor-scroll`), with these differences: the back link reads "Back to checkouts" and goes to `/`; the mode switch updates `draft.mode` and, since a plan list belongs to an account, also clears `draft.plans` when the mode changes, with the switch's existing confirmation for Live; there is no surcharge wiring, no leave guard beyond a `beforeunload` warning while `editor.saving === "saving"`; and the loading and not-found states reuse the same frames `BuilderPage` shows for a checkout, with the text "This portal no longer exists." Each `Section` gets a one-line `summary`: for actions, the names of the actions that are on joined with commas (or "View only"); for content, the headline or "No headline"; for branding, the same summary `BuilderPage` builds.

- [ ] **Step 10: List portals on the home page**

In `src/web/merchant/HomePage.tsx`, below the checkout grid, add a second titled group. Load with `merchantApi.listPortals()` alongside the checkouts. The heading row is `<div className="group-head"><h2 className="group-title">Subscription portals</h2><button type="button" className="button button-small" onClick={newPortal}>New portal</button></div>`. `newPortal` calls `merchantApi.createPortal({ name: "Subscription portal" })` and navigates to `/portal/<id>` with the same `navigate` the page already uses for a new checkout. Each portal is a `<li className="card">` reusing the checkout card's markup without the thumbnail's page: name linking to `/portal/<id>`, a line listing the actions that are on, the Test or Live badge, the edited time, and the same menu with Open and Delete (delete confirmation text: "Links to this portal will stop working for anyone who has them. This cannot be undone."). With no portals, show one line in place of the grid: "No portals yet. A portal is a page where your subscribers manage their subscription." Add `.group-head` and `.group-title` to `merchant.css` beside the page-head rules, using the same type scale as `.page-title` one step down.

Add the route in `src/web/App.tsx`: `| { name: "portal"; id: string }`, matched by `/^\/portal\/([^/]+)\/?$/`, rendered as `<MerchantGate><PortalPage key={route.id} id={route.id} /></MerchantGate>`.

Add to `merchant.css`, scoped `:where(.merchant)`, the plan picker's rows:

```css
:where(.merchant) .ed-plans { display: grid; gap: var(--m-space-2); margin: calc(var(--m-space-2) * -1) 0 0 44px; }
:where(.merchant) .ed-plan { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: var(--m-space-2); }
:where(.merchant) .ed-plan-price { color: var(--m-muted); font-variant-numeric: tabular-nums; }
```

using the spacing and color tokens `merchant.css` actually defines (check the names near `.ed-switches`).

- [ ] **Step 11: Run everything, then look at it**

Run: `bun test && bun run typecheck`
Expected: all pass.

Then start the server on the test account and look, with the Playwright script pattern used earlier in this project (`executablePath` set to the cached headless shell): open `/`, create a portal, toggle each action and confirm the preview's sections appear and disappear, switch desktop and phone, and reload to confirm the settings were saved. Screenshot the editor and read the screenshot. Fix what looks wrong before committing.

- [ ] **Step 12: Commit**

```bash
git add -A src tests
git commit -m "Add a portal editor to the builder, with a live preview"
```

---

### Task 9: Getting a link from the builder, the Developers tab, and the checkout's portal picker

**Files:**
- Create: `src/web/merchant/portal/PortalLinkDialog.tsx`, `src/web/merchant/portal/PortalDevelopers.tsx`, `src/web/merchant/portal/linkSnippets.ts`
- Modify: `src/web/merchant/editor/AfterSection.tsx`
- Test: `tests/linkSnippets.test.ts`

**Interfaces:**
- Consumes: `merchantApi.listSubscriptions`, `merchantApi.createLink`, `merchantApi.listPortals`, `Dialog`, `CopyButton`, `CodeBlock`, `Segmented`/`SelectField`.
- Produces: `linkSnippets(origin, portalId) → { curl: string; javascript: string; python: string }`.

- [ ] **Step 1: Write the failing test**

`tests/linkSnippets.test.ts`:

```ts
import { test, expect } from "bun:test";
import { linkSnippets } from "../src/web/merchant/portal/linkSnippets";

test("each snippet posts a subscription ID to the portal's links and reads the url back", () => {
  const s = linkSnippets("https://pay.example.com", "po_abc");
  for (const code of [s.curl, s.javascript, s.python]) {
    expect(code).toContain("https://pay.example.com/api/portals/po_abc/links");
    expect(code).toContain("subscriptionId");
    expect(code).not.toContain("—");
  }
  expect(s.curl).toStartWith("curl -X POST");
  expect(s.javascript).toContain("const { url } = await res.json();");
  expect(s.python).toContain('print(res.json()["url"])');
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `bun test tests/linkSnippets.test.ts`
Expected: FAIL, cannot find module.

- [ ] **Step 3: Write `src/web/merchant/portal/linkSnippets.ts`**

```ts
/** The one call an integrator makes: a subscription ID in, that subscriber's private link out. */
export function linkSnippets(origin: string, portalId: string) {
  const url = `${origin}/api/portals/${portalId}/links`;
  return {
    curl: `curl -X POST ${url} \\\n  -H "Content-Type: application/json" \\\n  -d '{ "subscriptionId": "1234567890" }'`,
    javascript: `const res = await fetch("${url}", {\n  method: "POST",\n  headers: { "Content-Type": "application/json" },\n  body: JSON.stringify({ subscriptionId: "1234567890" }),\n});\nconst { url } = await res.json();\n// Send your subscriber to url.`,
    python: `import requests\n\nres = requests.post(\n    "${url}",\n    json={"subscriptionId": "1234567890"},\n)\nprint(res.json()["url"])  # Send your subscriber here.`,
  };
}
```

- [ ] **Step 4: Write `PortalDevelopers.tsx`**

Read `DevelopersPanel.tsx` for how it lays out its language tabs and `CodeBlock`, and reuse those components and class names. The panel shows: one paragraph ("Ask for a link with a subscription ID from your gateway account. The answer's `url` is that subscriber's private page. It is shown once: only a hash of it is kept."), the three snippets from `linkSnippets(location.origin, portalId)` behind the same language switch, a short list of the optional `expiresIn` (seconds, from a minute to a year) and the responses (`201` with `id`, `url`, `expiresAt`; `422` when the account has no such subscription), and the same note the checkout panel carries about there being no API tokens yet (copy its wording).

- [ ] **Step 5: Write `PortalLinkDialog.tsx`**

Read `GetLink.tsx` and `Dialog.tsx` and build on `Dialog` the same way. Contents:

```tsx
// State: subscriptions (undefined loading, null unavailable), id (the text field), busy, error, link ({ url } | null).
// On open: merchantApi.listSubscriptions(mode).
// Body, before a link is made:
//   <TextField label="Subscription ID" value={id} onChange={setId} error={error} hint="From your gateway account, under Recurring." />
//   When subscriptions load and are not empty, a list titled "Or pick one from this account", each row a button
//   that fills the field: `${planTitle} · ${priceLine} · ${email ?? "no email"} · ${subscription.id}`. At most 20,
//   newest last as the gateway gives them.
//   When null: "This account's subscriptions could not be loaded. You can still enter an ID."
//   When empty: "This account has no subscriptions yet. Create one by paying a subscription checkout."
//   <button className="button button-primary" disabled={!id.trim() || busy}>Get link</button>
// After: the url in a read-only field with <CopyButton text={link.url} /> and an "Open" link (target="_blank",
//   rel="noreferrer"), the line "Anyone with this link can manage this subscription. It is shown once.", and
//   a "Make another" button that returns to the first state.
// Live portals show the same "Live: real payments" marking GetLink shows for a live checkout.
```

`planTitle` and `priceLine` come from `src/web/manage/format.ts`.

- [ ] **Step 6: Add the portal picker to a subscription checkout**

In `src/web/merchant/editor/AfterSection.tsx`, when `config.charge.type === "subscription"`, add at the end of the section a `Toggle` labelled "Let subscribers manage their subscription" with the hint "Adds a link on the receipt to a subscription portal." It is on when `config.manage.portalId` is set. Turning it on loads `merchantApi.listPortals()`, keeps those whose `config.mode` matches the checkout's, and sets `manage.portalId` to the first one. With more than one, show a `SelectField` labelled "Portal" under the toggle. With none, the toggle is disabled and its hint reads "Make a subscription portal first, from the checkouts page." (for a live checkout: "Make a live subscription portal first."). Show `editor.errorFor("manage.portalId")` under it. Changing the checkout's charge type away from subscription, or its mode, clears `manage.portalId`: do that in `useCheckoutEditor`'s `update` where it already settles surcharging after each edit (`settleSurcharge(next)`), with one more line: `if (next.charge.type !== "subscription") next.manage.portalId = null;` and, for a mode change, clear it when the mode differs from the previous draft's.

Update `describe`/summary text for the After payment section (find where "Shows a receipt page" is built) so a checkout with a portal reads "Shows a receipt page, with a manage link".

- [ ] **Step 7: Run everything, then look at it**

Run: `bun test && bun run typecheck`
Expected: all pass. Then, in the browser on the test account: open a portal, Get link, pick a subscription from the list, open the link; open the Developers tab and run the curl snippet's request from the page context; open the membership checkout's After payment section and switch the portal on. Screenshot each and read them.

- [ ] **Step 8: Commit**

```bash
git add -A src tests
git commit -m "Get a subscriber's link from the builder, and link a checkout to a portal"
```

---

### Task 10: Prove it on the test gateway, and document it

**Files:**
- Modify: `README.md`, `docs/gateway-notes.md`
- No new tests. This task is the end-to-end check the spec asks for.

- [ ] **Step 1: Run the whole flow in a browser against the test account**

Start a server with `PORT=3216 DATA_DIR=<scratchpad>/portal-data NODE_ENV=production bun --env-file=.env src/server/index.ts`. With a Playwright script (headless shell via `executablePath`, as before):

1. Create a portal through the API with two of the test account's saved plans (`theplan`, `quarter`).
2. Create a subscription checkout that names the portal. Pay it with `4111111111111111`, `10/29`, `999`.
3. On the receipt, follow "Manage your subscription".
4. Confirm the page shows the plan, the next payment date, "Visa ending 1111", and the first payment under Billing history with a Receipt link.
5. Change plan to a saved plan and confirm. Then read the subscription back from the gateway with a read-only query and confirm its `plan_id`.
6. Update the card to `5431 1111 1111 1111`, `11 / 30`. Confirm the page shows "Mastercard ending 1111, expires 11/30" and the gateway query agrees.
7. Cancel. Confirm the page shows the cancelled message with the date, the gateway returns nothing for the subscription, and reloading the link still shows the cancelled message.
8. Create a subscription directly at the gateway (`recurring=add_subscription` with `plan_id=theplan`, the test card), make a link for it through `POST /api/portals/:id/links`, open it, then cancel it so nothing is left behind.
9. Open a made-up `/m/<token>` and confirm the "no longer works" page.
10. Grep the server's log for both card numbers: neither may appear.

Take a screenshot at steps 4, 5, 6 and 7 at desktop and phone widths and read each one. Fix anything wrong and rerun.

- [ ] **Step 2: Record what the gateway did**

In `docs/gateway-notes.md`, add a "Subscriptions" section with the facts from the spec's table plus anything step 1 showed (for example what `update_subscription` does to `next_charge_date`, and whether the first charge appears under `subscription_id`). Record that the billing history query had no real recurring charge to return on this date, and the three dates on which the test account's subscriptions are due.

- [ ] **Step 3: Document it in the README**

Add a "Subscription portals" section after "Apple Pay and Google Pay" covering, in the README's existing voice and with no em dashes: what a portal is and who it is for; making one in the builder; getting a link (builder and API, with the `curl` request and the response); what the subscriber can do, and that each action can be switched off; that switching is between saved gateway plans and takes effect from the next payment; that cancelling is immediate at the gateway, cannot be undone, and the page then shows when the plan runs to; linking a subscription checkout to a portal (`"manage": { "portalId": "po_…" }`); and a "Known limits" list: card numbers are typed into this page and pass through this server (a stopgap, with the Payment Component as the replacement), billing history from the gateway is built to NMI's documentation and has not been seen against a real recurring charge, no login, no API tokens, and nothing notifies the integrator of a change. Add portals to "What works" and the limits to "Not yet built".

- [ ] **Step 4: Final checks and commit**

Run: `bun run typecheck && bun test`
Expected: clean, all pass. Stop the test server.

```bash
git add README.md docs/gateway-notes.md
git commit -m "Document subscription portals"
```

---

## Self-review notes

- **Spec coverage:** portal object (Task 1, 3, 4); link object and identical refusals (Task 3, 5); API (Task 4, 5); subscriber page and every state in the spec's table (Task 5, 7); changing the card, with the no-log, no-store test (Task 5); builder list, editor, get link, Developers, checkout picker (Task 8, 9); browser run and docs (Task 10). The spec's "rate limited like pay requests" is Task 5's `manageLimit`.
- **Deviation:** the sealed token for receipt links, stated at the top.
- **Known soft spots, deliberately left to the implementer with exact pointers:** the JSX body of `PortalPage`, the portal cards on the home page, `PortalDevelopers` and `PortalLinkDialog` are specified by structure, copy and the existing component to mirror, not as finished code, because each must match markup and class names in files this plan cannot restate in full. Each names the file to read first.
