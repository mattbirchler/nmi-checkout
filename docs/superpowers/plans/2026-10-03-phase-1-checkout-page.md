# Phase 1: Checkout Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A customer-facing checkout page, created through an API call, that takes real payments on the NMI test gateway for all four charge types, with saved cards and a receipt.

**Architecture:** One Bun server serves a React single-page app and JSON API routes. A checkout is one validated JSON configuration stored in SQLite. The checkout page renders from a secrets-free view of that configuration, tokenizes the card with Collect.js inline fields, and posts the token to the server, which recomputes the amount and calls the classic Payment API.

**Tech Stack:** Bun 1.4 (`Bun.serve` routes, HTML imports, `bun:sqlite`, `bun test`), TypeScript, React 19, zod 3, plain CSS with custom properties, Collect.js, NMI Payment API (`transact.php`) and Query API (`query.php`).

**Spec:** `docs/superpowers/specs/2026-10-03-nmi-checkout-design.md`

## Global Constraints

- `bun run dev` starts everything in one process on port 3000 (override with `PORT`).
- All money is integer cents in code, configuration and API. Convert to `x.xx` only at the gateway boundary. Currency is USD.
- The server recomputes the amount from the stored configuration. The only browser-supplied amount is `customAmount` on `custom` checkouts, validated against the configured minimum.
- Card numbers never reach the server. The server handles only the Collect.js `payment_token` or a Customer Vault ID.
- `TEST_API`, `LIVE_API`, `TEST_V4`, `LIVE_V4` never appear in any response. Only `TEST_PUBLIC` / `LIVE_PUBLIC` go to the browser.
- The Customer Vault ID is never sent to the checkout page.
- Gateway host is `https://secure.nmi.com` for both test and live keys.
- No em dashes in any user-facing text (UI copy, error messages, README).
- Surcharging is not built in this phase. The schema carries `surcharge.enabled` and rejects it on test and subscription checkouts.
- Commit after every task. Work on the `checkout-concept` branch. Never merge.
- Never print `.env` values in logs, tests or command output.

## Review Focus

1. A double click, a retry or a refresh during payment must produce one charge. (Task 7: idempotency tests.)
2. A customer-chosen amount typed as `1,000.50`, `$25`, `25.555`, `-5`, empty or absurdly large must either parse to exact cents or be rejected with a clear message. (Task 3 and Task 7 tests.)
3. The gateway timing out after the request was sent must not tell the customer "declined" and must not invite a blind retry. (Task 7: unreachable test.)
4. Collect.js failing to load or tokenize (ad blocker, bad connection) must show an error and release the pay button, not spin forever. (Task 10: manual check with the script blocked, plus the tokenize timeout path.)
5. A checkout whose Customer Vault ID no longer exists must fall back to new card entry, not a broken page. (Task 6 test.)

## File Structure

| File | Responsibility |
|---|---|
| `package.json`, `tsconfig.json` | Scripts and compiler settings |
| `src/shared/config.ts` | Checkout configuration schema, types, `parseConfig` |
| `src/shared/amount.ts` | Totals per charge type, money formatting and parsing |
| `src/shared/schedule.ts` | Subscription dates and gateway frequency fields |
| `src/shared/submission.ts` | Pay request schema and validation against a configuration |
| `src/shared/public.ts` | Types shared between server responses and the page |
| `src/server/env.ts` | Key lookup per mode |
| `src/server/db.ts` | SQLite storage for checkouts and payments |
| `src/server/gateway.ts` | Payment API and Query API client, decline messages |
| `src/server/pay.ts` | The pay flow |
| `src/server/app.ts` | API route table |
| `src/server/index.ts` | Starts the server, adds the HTML route |
| `src/web/index.html`, `src/web/main.tsx`, `src/web/App.tsx` | App shell and path router |
| `src/web/checkout/*` | Checkout page components |
| `src/web/styles/*.css` | Tokens and component styles |
| `scripts/probe-gateway.ts` | One-off checks of gateway behavior on the test account |
| `scripts/seed.ts` | Creates sample checkouts through the API |
| `tests/*.test.ts` | Unit and API tests |

---

### Task 1: Scaffold and dev server

**Files:**
- Create: `package.json`, `tsconfig.json`, `src/server/index.ts`, `src/server/app.ts`, `src/web/index.html`, `src/web/main.tsx`, `src/web/App.tsx`, `src/web/styles/base.css`, `tests/health.test.ts`
- Modify: `.gitignore`

**Interfaces:**
- Produces: `createRoutes(deps)` in `src/server/app.ts` returning a `Bun.serve` routes object. In this task `deps` is `{}` and the only route is `GET /api/health`.

- [ ] **Step 1: Create the project files**

`package.json`:

```json
{
  "name": "nmi-checkout",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "bun --hot src/server/index.ts",
    "test": "bun test",
    "typecheck": "tsc --noEmit",
    "seed": "bun scripts/seed.ts"
  }
}
```

Run: `bun add react react-dom zod@3 && bun add -d typescript @types/react @types/react-dom @types/bun`

`tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ESNext",
    "module": "Preserve",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "lib": ["ESNext", "DOM", "DOM.Iterable"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "skipLibCheck": true,
    "noEmit": true,
    "types": ["bun"]
  },
  "include": ["src", "tests", "scripts"]
}
```

Append to `.gitignore`:

```
node_modules
data/
```

- [ ] **Step 2: Write the failing test**

`tests/health.test.ts`:

```ts
import { test, expect } from "bun:test";
import { createRoutes } from "../src/server/app";

test("health route responds", async () => {
  const server = Bun.serve({ port: 0, routes: createRoutes({} as never) });
  const res = await fetch(`${server.url}api/health`);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
  server.stop(true);
});
```

Run: `bun test tests/health.test.ts`
Expected: FAIL, cannot find module `../src/server/app`.

- [ ] **Step 3: Implement**

`src/server/app.ts`:

```ts
export function createRoutes(_deps: unknown) {
  return {
    "/api/health": { GET: () => Response.json({ ok: true }) },
  };
}
```

`src/server/index.ts`:

```ts
import index from "../web/index.html";
import { createRoutes } from "./app";

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  routes: {
    ...createRoutes({} as never),
    "/api/*": () => Response.json({ error: "Not found" }, { status: 404 }),
    "/*": index,
  },
  development: { hmr: true, console: true },
});

console.log(`NMI Checkout running at ${server.url}`);
```

`src/web/index.html`:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>NMI Checkout</title>
    <link rel="stylesheet" href="./styles/base.css" />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="./main.tsx"></script>
  </body>
</html>
```

`src/web/main.tsx`:

```tsx
import { createRoot } from "react-dom/client";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(<App />);
```

`src/web/App.tsx`:

```tsx
export function App() {
  return <main>NMI Checkout</main>;
}
```

`src/web/styles/base.css`:

```css
*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; }
body { font-family: system-ui, sans-serif; -webkit-font-smoothing: antialiased; }
```

- [ ] **Step 4: Verify**

Run: `bun test tests/health.test.ts` and `bun run typecheck`
Expected: PASS, no type errors.

Run: `bun run dev`, then in another shell `curl -s localhost:3000/api/health` and `curl -s localhost:3000/c/anything | head -5`
Expected: `{"ok":true}` and the HTML shell. Stop the server.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "Scaffold Bun server and React shell"
```

---

### Task 2: Checkout configuration schema

**Files:**
- Create: `src/shared/config.ts`, `tests/config.test.ts`

**Interfaces:**
- Produces:
  - `checkoutConfigSchema` (zod), `type CheckoutConfig`, `type Charge`, `type FieldMode = "off" | "optional" | "required"`
  - `FONTS: readonly string[]`
  - `type FieldError = { field: string; message: string }`
  - `parseConfig(input: unknown): { ok: true; config: CheckoutConfig } | { ok: false; errors: FieldError[] }`

- [ ] **Step 1: Write the failing tests**

`tests/config.test.ts`:

```ts
import { test, expect } from "bun:test";
import { parseConfig } from "../src/shared/config";

const minimal = { name: "Invoice", charge: { type: "fixed", amount: 2500 } };

test("fills defaults for a minimal fixed checkout", () => {
  const r = parseConfig(minimal);
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  expect(r.config.mode).toBe("test");
  expect(r.config.fields.email).toBe("required");
  expect(r.config.fields.billingAddress).toBe("off");
  expect(r.config.branding.layout).toBe("split");
  expect(r.config.customer.vaultId).toBeNull();
  expect(r.config.surcharge.enabled).toBe(false);
});

test("accepts every charge type", () => {
  const charges = [
    { type: "fixed", amount: 100 },
    { type: "items", items: [{ name: "Mug", unitAmount: 1200, quantity: 2 }], tax: 198, shipping: 500 },
    { type: "custom", minimum: 500, presets: [1000, 2500] },
    { type: "subscription", amount: 1900, interval: "month" },
  ];
  for (const charge of charges) expect(parseConfig({ name: "x", charge }).ok).toBe(true);
});

test("rejects non-integer and zero amounts", () => {
  expect(parseConfig({ name: "x", charge: { type: "fixed", amount: 25.5 } }).ok).toBe(false);
  expect(parseConfig({ name: "x", charge: { type: "fixed", amount: 0 } }).ok).toBe(false);
});

test("reports the field path for an error", () => {
  const r = parseConfig({ name: "x", charge: { type: "items", items: [] } });
  if (r.ok) throw new Error("expected failure");
  expect(r.errors[0]!.field).toBe("charge.items");
});

test("rejects surcharge on test and on subscriptions", () => {
  const onTest = parseConfig({ ...minimal, mode: "test", surcharge: { enabled: true } });
  const onSub = parseConfig({
    name: "x", mode: "live", surcharge: { enabled: true },
    charge: { type: "subscription", amount: 1900, interval: "month" },
  });
  expect(onTest.ok).toBe(false);
  expect(onSub.ok).toBe(false);
  expect(parseConfig({ ...minimal, mode: "live", surcharge: { enabled: true } }).ok).toBe(true);
});

test("rejects presets below the minimum, duplicate custom field ids and empty dropdowns", () => {
  expect(parseConfig({ name: "x", charge: { type: "custom", minimum: 500, presets: [100] } }).ok).toBe(false);
  const field = { id: "po", label: "PO number", type: "text" };
  expect(parseConfig({ ...minimal, fields: { custom: [field, field] } }).ok).toBe(false);
  expect(parseConfig({ ...minimal, fields: { custom: [{ id: "size", label: "Size", type: "dropdown" }] } }).ok).toBe(false);
});

test("rejects a bad brand color and an unknown font", () => {
  expect(parseConfig({ ...minimal, branding: { color: "blue" } }).ok).toBe(false);
  expect(parseConfig({ ...minimal, branding: { font: "Comic Sans" } }).ok).toBe(false);
});
```

Run: `bun test tests/config.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 2: Implement**

`src/shared/config.ts`:

```ts
import { z } from "zod";

export const FONTS = ["Inter", "DM Sans", "Manrope", "IBM Plex Sans", "Source Serif 4"] as const;

const cents = z.number().int().min(0).max(99_999_999);
const text = (max: number) => z.string().trim().max(max);
const fieldMode = z.enum(["off", "optional", "required"]);
export type FieldMode = z.infer<typeof fieldMode>;

const charge = z.discriminatedUnion("type", [
  z.object({ type: z.literal("fixed"), amount: cents.min(1), description: text(200).default("") }),
  z.object({
    type: z.literal("items"),
    items: z.array(z.object({
      name: text(120).min(1),
      unitAmount: cents,
      quantity: z.number().int().min(1).max(999),
    })).min(1).max(50),
    tax: cents.default(0),
    shipping: cents.default(0),
  }),
  z.object({
    type: z.literal("custom"),
    minimum: cents.min(1).default(100),
    presets: z.array(cents.min(1)).max(6).default([]),
    description: text(200).default(""),
  }),
  z.object({
    type: z.literal("subscription"),
    amount: cents.min(1),
    interval: z.enum(["week", "month", "year"]),
    payments: z.number().int().min(0).max(999).default(0), // 0 means until cancelled
    description: text(200).default(""),
  }),
]);
export type Charge = z.infer<typeof charge>;

const customField = z.object({
  id: z.string().regex(/^[a-z0-9_]{1,40}$/),
  label: text(120).min(1),
  type: z.enum(["text", "dropdown", "checkbox"]),
  options: z.array(text(80).min(1)).max(30).default([]),
  required: z.boolean().default(false),
});

const fields = z.object({
  email: fieldMode.default("required"),
  phone: fieldMode.default("off"),
  company: fieldMode.default("off"),
  billingAddress: fieldMode.default("off"),
  shippingAddress: fieldMode.default("off"),
  custom: z.array(customField).max(10).default([]),
}).default({});

const content = z.object({
  headline: text(120).default(""),
  description: text(1000).default(""),
  blocks: z.array(z.object({ id: z.string().min(1).max(40), text: text(2000).min(1) })).max(6).default([]),
  consents: z.array(z.object({
    id: z.string().regex(/^[a-z0-9_]{1,40}$/),
    label: text(300).min(1),
    required: z.boolean().default(true),
  })).max(4).default([]),
  links: z.array(z.object({ label: text(60).min(1), url: z.string().url().max(500) })).max(4).default([]),
  thankYou: text(500).default("Thank you. Your payment was received."),
}).default({});

const branding = z.object({
  logo: z.string().max(700_000).nullable().default(null), // URL or data URL
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#0B5FFF"),
  font: z.enum(FONTS).default("Inter"),
  corners: z.enum(["sharp", "rounded", "pill"]).default("rounded"),
  theme: z.enum(["light", "dark"]).default("light"),
  layout: z.enum(["split", "centered", "compact"]).default("split"),
}).default({});

export const checkoutConfigSchema = z.object({
  name: text(80).min(1),
  mode: z.enum(["test", "live"]).default("test"),
  charge,
  fields,
  content,
  branding,
  customer: z.object({
    vaultId: z.string().trim().min(1).max(64).nullable().default(null),
    offerSave: z.boolean().default(false),
  }).default({}),
  surcharge: z.object({ enabled: z.boolean().default(false) }).default({}),
}).superRefine((c, ctx) => {
  const issue = (path: (string | number)[], message: string) =>
    ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });

  if (c.surcharge.enabled && c.mode === "test")
    issue(["surcharge", "enabled"], "Surcharging requires a live checkout");
  if (c.surcharge.enabled && c.charge.type === "subscription")
    issue(["surcharge", "enabled"], "Surcharging is not available for subscriptions yet");

  if (c.charge.type === "custom") {
    const min = c.charge.minimum;
    c.charge.presets.forEach((p, i) => {
      if (p < min) issue(["charge", "presets", i], "Preset is below the minimum amount");
    });
  }

  const seen = new Set<string>();
  c.fields.custom.forEach((f, i) => {
    if (seen.has(f.id)) issue(["fields", "custom", i, "id"], "Custom field ids must be unique");
    seen.add(f.id);
    if (f.type === "dropdown" && f.options.length === 0)
      issue(["fields", "custom", i, "options"], "A dropdown needs at least one option");
  });
});

export type CheckoutConfig = z.infer<typeof checkoutConfigSchema>;
export type FieldError = { field: string; message: string };

export function parseConfig(input: unknown):
  | { ok: true; config: CheckoutConfig }
  | { ok: false; errors: FieldError[] } {
  const r = checkoutConfigSchema.safeParse(input);
  if (r.success) return { ok: true, config: r.data };
  return {
    ok: false,
    errors: r.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
  };
}
```

- [ ] **Step 3: Verify**

Run: `bun test tests/config.test.ts && bun run typecheck`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add -A && git commit -m "Add checkout configuration schema"
```

---

### Task 3: Amounts and subscription schedule

**Files:**
- Create: `src/shared/amount.ts`, `src/shared/schedule.ts`, `tests/amount.test.ts`, `tests/schedule.test.ts`

**Interfaces:**
- Consumes: `Charge` from `src/shared/config.ts`
- Produces:
  - `type Totals = { lines: { label: string; detail?: string; amount: number }[]; subtotal: number; tax: number; shipping: number; total: number }`
  - `class AmountError extends Error`
  - `computeTotals(charge: Charge, customAmount?: number): Totals` (throws `AmountError`)
  - `formatMoney(cents: number): string`, `toGatewayAmount(cents: number): string`, `parseAmountInput(input: string): number | null`
  - `nextBillingDate(interval: "week" | "month" | "year", from: Date): Date`
  - `gatewayDate(d: Date): string` (YYYYMMDD, UTC)
  - `frequencyParams(interval, from: Date): Record<string, string>`

- [ ] **Step 1: Write the failing tests**

`tests/amount.test.ts`:

```ts
import { test, expect } from "bun:test";
import { computeTotals, AmountError, formatMoney, toGatewayAmount, parseAmountInput } from "../src/shared/amount";

test("fixed", () => {
  const t = computeTotals({ type: "fixed", amount: 2500, description: "Invoice 1042" });
  expect(t.total).toBe(2500);
  expect(t.lines).toEqual([{ label: "Invoice 1042", amount: 2500 }]);
});

test("items add tax and shipping", () => {
  const t = computeTotals({
    type: "items",
    items: [{ name: "Mug", unitAmount: 1200, quantity: 2 }, { name: "Bag", unitAmount: 999, quantity: 1 }],
    tax: 272, shipping: 500,
  });
  expect(t.subtotal).toBe(3399);
  expect(t.total).toBe(4171);
  expect(t.lines[0]).toEqual({ label: "Mug", detail: "Qty 2", amount: 2400 });
});

test("custom amount must be an integer at or above the minimum", () => {
  const charge = { type: "custom" as const, minimum: 500, presets: [], description: "" };
  expect(computeTotals(charge, 500).total).toBe(500);
  expect(() => computeTotals(charge, 499)).toThrow(AmountError);
  expect(() => computeTotals(charge, undefined)).toThrow(AmountError);
  expect(() => computeTotals(charge, 10.5)).toThrow(AmountError);
  expect(() => computeTotals(charge, 100_000_000)).toThrow(AmountError);
});

test("subscription charges the plan amount today", () => {
  const t = computeTotals({ type: "subscription", amount: 1900, interval: "month", payments: 0, description: "" });
  expect(t.total).toBe(1900);
});

test("formatting", () => {
  expect(formatMoney(123456)).toBe("$1,234.56");
  expect(toGatewayAmount(5)).toBe("0.05");
  expect(toGatewayAmount(123456)).toBe("1234.56");
});

test("parseAmountInput", () => {
  expect(parseAmountInput("25")).toBe(2500);
  expect(parseAmountInput("$25.5")).toBe(2550);
  expect(parseAmountInput("1,000.50")).toBe(100050);
  expect(parseAmountInput(" 19.99 ")).toBe(1999);
  expect(parseAmountInput("0.07")).toBe(7);
  for (const bad of ["", "abc", "-5", "25.555", "1.2.3", "1e3", "999999999"]) {
    expect(parseAmountInput(bad)).toBeNull();
  }
});
```

`tests/schedule.test.ts`:

```ts
import { test, expect } from "bun:test";
import { nextBillingDate, gatewayDate, frequencyParams } from "../src/shared/schedule";

const d = (s: string) => new Date(`${s}T12:00:00Z`);

test("next billing date", () => {
  expect(gatewayDate(nextBillingDate("week", d("2026-10-03")))).toBe("20261010");
  expect(gatewayDate(nextBillingDate("month", d("2026-10-03")))).toBe("20261103");
  expect(gatewayDate(nextBillingDate("year", d("2026-10-03")))).toBe("20271003");
});

test("month end clamps", () => {
  expect(gatewayDate(nextBillingDate("month", d("2027-01-31")))).toBe("20270228");
  expect(gatewayDate(nextBillingDate("year", d("2028-02-29")))).toBe("20290228");
});

test("frequency params", () => {
  expect(frequencyParams("week", d("2026-10-03"))).toEqual({ day_frequency: "7" });
  expect(frequencyParams("month", d("2026-10-03"))).toEqual({ month_frequency: "1", day_of_month: "3" });
  expect(frequencyParams("year", d("2026-10-31"))).toEqual({ month_frequency: "12", day_of_month: "31" });
});
```

Run: `bun test tests/amount.test.ts tests/schedule.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 2: Implement**

`src/shared/amount.ts`:

```ts
import type { Charge } from "./config";

export type Totals = {
  lines: { label: string; detail?: string; amount: number }[];
  subtotal: number;
  tax: number;
  shipping: number;
  total: number;
};

export class AmountError extends Error {}

const MAX = 99_999_999;

export function computeTotals(charge: Charge, customAmount?: number): Totals {
  const flat = (label: string, amount: number): Totals => ({
    lines: [{ label, amount }], subtotal: amount, tax: 0, shipping: 0, total: amount,
  });

  switch (charge.type) {
    case "fixed":
      return flat(charge.description || "Payment", charge.amount);
    case "subscription":
      return flat(charge.description || "Subscription", charge.amount);
    case "custom": {
      if (customAmount === undefined || !Number.isInteger(customAmount))
        throw new AmountError("Enter an amount");
      if (customAmount < charge.minimum)
        throw new AmountError(`The minimum amount is ${formatMoney(charge.minimum)}`);
      if (customAmount > MAX) throw new AmountError("That amount is too large");
      return flat(charge.description || "Payment", customAmount);
    }
    case "items": {
      const lines = charge.items.map((i) => ({
        label: i.name,
        ...(i.quantity > 1 ? { detail: `Qty ${i.quantity}` } : {}),
        amount: i.unitAmount * i.quantity,
      }));
      const subtotal = lines.reduce((s, l) => s + l.amount, 0);
      const total = subtotal + charge.tax + charge.shipping;
      if (total < 1) throw new AmountError("The total must be more than zero");
      if (total > MAX) throw new AmountError("That amount is too large");
      return { lines, subtotal, tax: charge.tax, shipping: charge.shipping, total };
    }
  }
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export const formatMoney = (cents: number) => usd.format(cents / 100);
export const toGatewayAmount = (cents: number) => (cents / 100).toFixed(2);

export function parseAmountInput(input: string): number | null {
  const cleaned = input.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, frac = ""] = cleaned.split(".");
  const value = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return value > MAX ? null : value;
}
```

`src/shared/schedule.ts`:

```ts
type Interval = "week" | "month" | "year";

function addMonths(d: Date, n: number): Date {
  const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d.getUTCDate(), lastDay));
  return first;
}

export function nextBillingDate(interval: Interval, from: Date): Date {
  if (interval === "week") return new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() + 7));
  return addMonths(from, interval === "month" ? 1 : 12);
}

export function gatewayDate(d: Date): string {
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

export function frequencyParams(interval: Interval, from: Date): Record<string, string> {
  if (interval === "week") return { day_frequency: "7" };
  return {
    month_frequency: interval === "month" ? "1" : "12",
    day_of_month: String(from.getUTCDate()),
  };
}
```

- [ ] **Step 3: Verify**

Run: `bun test tests/amount.test.ts tests/schedule.test.ts && bun run typecheck`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add -A && git commit -m "Add amount calculation and subscription schedule"
```

---

### Task 4: Storage

**Files:**
- Create: `src/server/db.ts`, `tests/db.test.ts`

**Interfaces:**
- Consumes: `CheckoutConfig`
- Produces:
  - `type CheckoutRow = { id: string; config: CheckoutConfig; createdAt: string; updatedAt: string }`
  - `type PaymentStatus = "pending" | "paid" | "failed" | "unknown"`
  - `type PaymentRow = { id: string; checkoutId: string; attemptId: string; status: PaymentStatus; amount: number; transactionId: string | null; subscriptionId: string | null; subscriptionError: string | null; cardBrand: string | null; cardLast4: string | null; message: string | null; nextBillingDate: string | null; createdAt: string }`
  - `createDb(path: string): Db` where `Db` has `insertCheckout(id, config)`, `getCheckout(id): CheckoutRow | null`, `updateCheckout(id, config): boolean`, `listCheckouts(): CheckoutRow[]`, `insertPayment(p: { id; checkoutId; attemptId; amount; cardBrand; cardLast4 }): boolean` (false when `attemptId` already exists), `getPayment(id): PaymentRow | null`, `getPaymentByAttempt(attemptId): PaymentRow | null`, `updatePayment(id, patch: Partial<Omit<PaymentRow, "id" | "checkoutId" | "attemptId" | "createdAt">>): void`
  - `newId(prefix: "co" | "pay"): string`

- [ ] **Step 1: Write the failing tests**

`tests/db.test.ts`:

```ts
import { test, expect } from "bun:test";
import { createDb, newId } from "../src/server/db";
import { parseConfig } from "../src/shared/config";

const config = () => {
  const r = parseConfig({ name: "Invoice", charge: { type: "fixed", amount: 2500 } });
  if (!r.ok) throw new Error("bad fixture");
  return r.config;
};

test("checkout round trip", () => {
  const db = createDb(":memory:");
  const id = newId("co");
  expect(id).toMatch(/^co_[A-Za-z0-9]{16}$/);
  db.insertCheckout(id, config());
  expect(db.getCheckout(id)!.config.name).toBe("Invoice");
  expect(db.getCheckout("co_missing")).toBeNull();
  expect(db.updateCheckout(id, { ...config(), name: "Renamed" })).toBe(true);
  expect(db.updateCheckout("co_missing", config())).toBe(false);
  expect(db.listCheckouts().map((c) => c.config.name)).toEqual(["Renamed"]);
});

test("payments are unique per attempt", () => {
  const db = createDb(":memory:");
  db.insertCheckout("co_1", config());
  const base = { checkoutId: "co_1", attemptId: "a-1", amount: 2500, cardBrand: "visa", cardLast4: "1111" };
  expect(db.insertPayment({ id: "pay_1", ...base })).toBe(true);
  expect(db.insertPayment({ id: "pay_2", ...base })).toBe(false);
  expect(db.getPaymentByAttempt("a-1")!.id).toBe("pay_1");
  expect(db.getPayment("pay_1")!.status).toBe("pending");
  db.updatePayment("pay_1", { status: "paid", transactionId: "123" });
  const p = db.getPayment("pay_1")!;
  expect(p.status).toBe("paid");
  expect(p.transactionId).toBe("123");
  expect(p.cardLast4).toBe("1111");
});
```

Run: `bun test tests/db.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 2: Implement**

`src/server/db.ts`:

```ts
import { Database } from "bun:sqlite";
import type { CheckoutConfig } from "../shared/config";

export type CheckoutRow = { id: string; config: CheckoutConfig; createdAt: string; updatedAt: string };
export type PaymentStatus = "pending" | "paid" | "failed" | "unknown";
export type PaymentRow = {
  id: string; checkoutId: string; attemptId: string; status: PaymentStatus; amount: number;
  transactionId: string | null; subscriptionId: string | null; subscriptionError: string | null;
  cardBrand: string | null; cardLast4: string | null; message: string | null;
  nextBillingDate: string | null; createdAt: string;
};
type PaymentPatch = Partial<Omit<PaymentRow, "id" | "checkoutId" | "attemptId" | "createdAt">>;

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
export function newId(prefix: "co" | "pay"): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `${prefix}_${Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("")}`;
}

const COLUMNS: Record<keyof PaymentPatch, string> = {
  status: "status", amount: "amount", transactionId: "transaction_id",
  subscriptionId: "subscription_id", subscriptionError: "subscription_error",
  cardBrand: "card_brand", cardLast4: "card_last4", message: "message",
  nextBillingDate: "next_billing_date",
};

export function createDb(path: string) {
  const db = new Database(path, { create: true });
  db.run(`CREATE TABLE IF NOT EXISTS checkouts (
    id TEXT PRIMARY KEY, config TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
  db.run(`CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY, checkout_id TEXT NOT NULL, attempt_id TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending', amount INTEGER NOT NULL,
    transaction_id TEXT, subscription_id TEXT, subscription_error TEXT,
    card_brand TEXT, card_last4 TEXT, message TEXT, next_billing_date TEXT,
    created_at TEXT NOT NULL)`);

  const toCheckout = (r: any): CheckoutRow => ({
    id: r.id, config: JSON.parse(r.config), createdAt: r.created_at, updatedAt: r.updated_at,
  });
  const toPayment = (r: any): PaymentRow => ({
    id: r.id, checkoutId: r.checkout_id, attemptId: r.attempt_id, status: r.status, amount: r.amount,
    transactionId: r.transaction_id, subscriptionId: r.subscription_id,
    subscriptionError: r.subscription_error, cardBrand: r.card_brand, cardLast4: r.card_last4,
    message: r.message, nextBillingDate: r.next_billing_date, createdAt: r.created_at,
  });
  const now = () => new Date().toISOString();

  return {
    insertCheckout(id: string, config: CheckoutConfig) {
      db.query("INSERT INTO checkouts VALUES (?, ?, ?, ?)").run(id, JSON.stringify(config), now(), now());
    },
    getCheckout(id: string): CheckoutRow | null {
      const r = db.query("SELECT * FROM checkouts WHERE id = ?").get(id);
      return r ? toCheckout(r) : null;
    },
    updateCheckout(id: string, config: CheckoutConfig): boolean {
      const r = db.query("UPDATE checkouts SET config = ?, updated_at = ? WHERE id = ?")
        .run(JSON.stringify(config), now(), id);
      return r.changes > 0;
    },
    listCheckouts(): CheckoutRow[] {
      return db.query("SELECT * FROM checkouts ORDER BY created_at DESC").all().map(toCheckout);
    },
    insertPayment(p: { id: string; checkoutId: string; attemptId: string; amount: number; cardBrand: string | null; cardLast4: string | null }): boolean {
      const r = db.query(`INSERT OR IGNORE INTO payments
        (id, checkout_id, attempt_id, amount, card_brand, card_last4, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(p.id, p.checkoutId, p.attemptId, p.amount, p.cardBrand, p.cardLast4, now());
      return r.changes > 0;
    },
    getPayment(id: string): PaymentRow | null {
      const r = db.query("SELECT * FROM payments WHERE id = ?").get(id);
      return r ? toPayment(r) : null;
    },
    getPaymentByAttempt(attemptId: string): PaymentRow | null {
      const r = db.query("SELECT * FROM payments WHERE attempt_id = ?").get(attemptId);
      return r ? toPayment(r) : null;
    },
    updatePayment(id: string, patch: PaymentPatch) {
      const keys = Object.keys(patch) as (keyof PaymentPatch)[];
      if (keys.length === 0) return;
      const sets = keys.map((k) => `${COLUMNS[k]} = ?`).join(", ");
      db.query(`UPDATE payments SET ${sets} WHERE id = ?`).run(...keys.map((k) => patch[k] as any), id);
    },
  };
}
export type Db = ReturnType<typeof createDb>;
```

- [ ] **Step 3: Verify**

Run: `bun test tests/db.test.ts && bun run typecheck`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add -A && git commit -m "Add SQLite storage for checkouts and payments"
```

---

### Task 5: Gateway client and test-account probe

**Files:**
- Create: `src/server/env.ts`, `src/server/gateway.ts`, `tests/gateway.test.ts`, `scripts/probe-gateway.ts`, `docs/gateway-notes.md`

**Interfaces:**
- Produces:
  - `type Keys = { securityKey: string; v4Key: string; tokenizationKey: string }`
  - `keysFor(mode: "test" | "live", env?: Record<string, string | undefined>): Keys | null`
  - `type GatewayResult = { status: "approved" | "declined" | "error"; code: string; text: string; transactionId: string | null; customerVaultId: string | null; subscriptionId: string | null }`
  - `type VaultCustomer = { brand: string | null; last4: string | null; exp: string | null; bin: string | null }`
  - `class GatewayUnreachable extends Error`
  - `createGateway(fetchImpl?: typeof fetch): Gateway` with `transact(securityKey: string, params: Record<string, string>): Promise<GatewayResult>` (throws `GatewayUnreachable`) and `getVaultCustomer(securityKey: string, vaultId: string): Promise<VaultCustomer | null>` (never throws; null when missing or unreachable)
  - `customerMessage(r: GatewayResult): string`

Background for the implementer: the Payment API takes `application/x-www-form-urlencoded` and answers with a query string such as `response=1&responsetext=SUCCESS&transactionid=123&response_code=100`. `response` is `1` approved, `2` declined, `3` error. An error response can still carry `response_code=100`, so branch on `response`. The Query API answers with XML.

- [ ] **Step 1: Write the failing tests**

`tests/gateway.test.ts`:

```ts
import { test, expect } from "bun:test";
import { createGateway, customerMessage, GatewayUnreachable } from "../src/server/gateway";
import { keysFor } from "../src/server/env";

const stub = (body: string, capture?: (url: string, init: RequestInit) => void) =>
  (async (url: any, init: any) => { capture?.(String(url), init); return new Response(body); }) as unknown as typeof fetch;

test("posts form-encoded params with the security key", async () => {
  let url = "", sent = "";
  const gw = createGateway(stub("response=1&responsetext=SUCCESS&transactionid=99&response_code=100",
    (u, init) => { url = u; sent = String(init.body); }));
  const r = await gw.transact("key123", { type: "sale", amount: "25.00", payment_token: "tok" });
  expect(url).toBe("https://secure.nmi.com/api/transact.php");
  const params = new URLSearchParams(sent);
  expect(params.get("security_key")).toBe("key123");
  expect(params.get("amount")).toBe("25.00");
  expect(r).toMatchObject({ status: "approved", code: "100", transactionId: "99" });
});

test("drops empty params", async () => {
  let sent = "";
  const gw = createGateway(stub("response=1", (_u, init) => { sent = String(init.body); }));
  await gw.transact("k", { type: "sale", company: "" });
  expect(new URLSearchParams(sent).has("company")).toBe(false);
});

test("declined and error statuses", async () => {
  const declined = await createGateway(stub("response=2&responsetext=DECLINE&transactionid=5&response_code=202")).transact("k", {});
  expect(declined.status).toBe("declined");
  expect(customerMessage(declined)).toBe("Your card has insufficient funds. Try a different card.");
  const error = await createGateway(stub("response=3&responsetext=Invalid+token+REFID:1&response_code=100")).transact("k", {});
  expect(error.status).toBe("error");
  expect(customerMessage(error)).toBe("We couldn't process this payment. Please try again.");
});

test("returns the vault and subscription ids", async () => {
  const r = await createGateway(stub("response=1&customer_vault_id=abc&subscription_id=77")).transact("k", {});
  expect(r.customerVaultId).toBe("abc");
  expect(r.subscriptionId).toBe("77");
});

test("network failure and non-gateway bodies throw GatewayUnreachable", async () => {
  const down = createGateway((async () => { throw new Error("ECONNRESET"); }) as unknown as typeof fetch);
  await expect(down.transact("k", {})).rejects.toBeInstanceOf(GatewayUnreachable);
  const html = createGateway(stub("<html>502 Bad Gateway</html>"));
  await expect(html.transact("k", {})).rejects.toBeInstanceOf(GatewayUnreachable);
});

test("vault customer parsing", async () => {
  const xml = `<?xml version="1.0"?><nm_response><customer_vault><customer id="1">
    <cc_number>4xxxxxxxxxxx1111</cc_number><cc_exp>1029</cc_exp><cc_bin>411111</cc_bin><cc_type>Visa</cc_type>
    </customer></customer_vault></nm_response>`;
  const c = await createGateway(stub(xml)).getVaultCustomer("k", "abc");
  expect(c).toEqual({ brand: "visa", last4: "1111", exp: "1029", bin: "411111" });
});

test("vault customer missing or unreachable gives null", async () => {
  expect(await createGateway(stub("<nm_response><customer_vault></customer_vault></nm_response>")).getVaultCustomer("k", "x")).toBeNull();
  const down = createGateway((async () => { throw new Error("down"); }) as unknown as typeof fetch);
  expect(await down.getVaultCustomer("k", "x")).toBeNull();
});

test("keysFor", () => {
  const env = { TEST_API: "a", TEST_V4: "b", TEST_PUBLIC: "c", LIVE_API: "d" };
  expect(keysFor("test", env)).toEqual({ securityKey: "a", v4Key: "b", tokenizationKey: "c" });
  expect(keysFor("live", env)).toBeNull();
});
```

Run: `bun test tests/gateway.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 2: Implement**

`src/server/env.ts`:

```ts
export type Keys = { securityKey: string; v4Key: string; tokenizationKey: string };

export function keysFor(
  mode: "test" | "live",
  env: Record<string, string | undefined> = process.env,
): Keys | null {
  const p = mode === "live" ? "LIVE" : "TEST";
  const securityKey = env[`${p}_API`], v4Key = env[`${p}_V4`], tokenizationKey = env[`${p}_PUBLIC`];
  if (!securityKey || !v4Key || !tokenizationKey) return null;
  return { securityKey, v4Key, tokenizationKey };
}
```

`src/server/gateway.ts`:

```ts
const HOST = "https://secure.nmi.com";

export type GatewayResult = {
  status: "approved" | "declined" | "error";
  code: string;
  text: string;
  transactionId: string | null;
  customerVaultId: string | null;
  subscriptionId: string | null;
};
export type VaultCustomer = { brand: string | null; last4: string | null; exp: string | null; bin: string | null };
export class GatewayUnreachable extends Error {}

function form(securityKey: string, params: Record<string, string>): URLSearchParams {
  const body = new URLSearchParams({ security_key: securityKey });
  for (const [k, v] of Object.entries(params)) if (v !== "") body.set(k, v);
  return body;
}

const xmlText = (xml: string, tag: string): string | null => {
  const m = xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`));
  return m && m[1] !== "" ? m[1]! : null;
};

export function createGateway(fetchImpl: typeof fetch = fetch) {
  async function post(path: string, body: URLSearchParams): Promise<string> {
    try {
      const res = await fetchImpl(`${HOST}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
        signal: AbortSignal.timeout(30_000),
      });
      return await res.text();
    } catch (e) {
      throw new GatewayUnreachable(e instanceof Error ? e.message : "request failed");
    }
  }

  return {
    async transact(securityKey: string, params: Record<string, string>): Promise<GatewayResult> {
      const text = await post("/api/transact.php", form(securityKey, params));
      const r = new URLSearchParams(text);
      const response = r.get("response");
      if (response !== "1" && response !== "2" && response !== "3")
        throw new GatewayUnreachable("unrecognized gateway response");
      return {
        status: response === "1" ? "approved" : response === "2" ? "declined" : "error",
        code: r.get("response_code") ?? "",
        text: r.get("responsetext") ?? "",
        transactionId: r.get("transactionid") || null,
        customerVaultId: r.get("customer_vault_id") || null,
        subscriptionId: r.get("subscription_id") || null,
      };
    },

    async getVaultCustomer(securityKey: string, vaultId: string): Promise<VaultCustomer | null> {
      let xml: string;
      try {
        xml = await post("/api/query.php", form(securityKey, { report_type: "customer_vault", customer_vault_id: vaultId }));
      } catch {
        return null;
      }
      const number = xmlText(xml, "cc_number");
      if (!number) return null;
      return {
        brand: xmlText(xml, "cc_type")?.toLowerCase() ?? null,
        last4: number.slice(-4),
        exp: xmlText(xml, "cc_exp"),
        bin: xmlText(xml, "cc_bin"),
      };
    },
  };
}
export type Gateway = ReturnType<typeof createGateway>;

const DECLINES: Record<string, string> = {
  "201": "Your card was declined. Try a different card or contact your bank.",
  "202": "Your card has insufficient funds. Try a different card.",
  "203": "This charge is over your card's limit. Try a different card.",
  "204": "Your card doesn't allow this type of purchase. Try a different card.",
  "220": "The card details don't look right. Check them and try again.",
  "221": "The card details don't look right. Check them and try again.",
  "222": "The card details don't look right. Check them and try again.",
  "223": "Your card has expired. Try a different card.",
  "224": "The expiration date is incorrect. Check it and try again.",
  "225": "The security code is incorrect. Check it and try again.",
  "240": "Your bank needs to approve this payment. Contact your bank, then try again.",
};

export function customerMessage(r: GatewayResult): string {
  if (r.status === "error") return "We couldn't process this payment. Please try again.";
  return DECLINES[r.code] ?? "Your card was declined. Try a different card or contact your bank.";
}
```

- [ ] **Step 3: Verify**

Run: `bun test tests/gateway.test.ts && bun run typecheck`
Expected: PASS.

- [ ] **Step 4: Write and run the probe against the test account**

The docs leave four things unstated. The probe settles them on the test account before the pay flow is built on top. It uses published test card numbers sent straight from the server, which is acceptable only for this script.

`scripts/probe-gateway.ts`:

```ts
import { createGateway } from "../src/server/gateway";
import { keysFor } from "../src/server/env";
import { nextBillingDate, gatewayDate, frequencyParams } from "../src/shared/schedule";

const keys = keysFor("test");
if (!keys) throw new Error("TEST_API, TEST_V4 and TEST_PUBLIC must be set in .env");
const gw = createGateway();
const card = { ccnumber: "4111111111111111", ccexp: "1029", cvv: "999" };
const show = (label: string, value: unknown) => console.log(`\n== ${label}\n`, value);

const approved = await gw.transact(keys.securityKey, { type: "sale", amount: "10.00", ...card });
show("1. sale of 10.00 (expect approved)", approved);

const declined = await gw.transact(keys.securityKey, { type: "sale", amount: "0.50", ...card });
show("2. sale of 0.50 (expect declined, code 200)", declined);

const vaulted = await gw.transact(keys.securityKey, {
  type: "sale", amount: "11.00", ...card, customer_vault: "add_customer",
  stored_credential_indicator: "stored", initiated_by: "customer", first_name: "Probe", last_name: "Customer",
});
show("3. sale + add to vault (expect customerVaultId)", vaulted);

if (vaulted.customerVaultId) {
  show("4. vault lookup (expect brand, last4, exp, bin)", await gw.getVaultCustomer(keys.securityKey, vaulted.customerVaultId));
  show("5. sale with saved card (expect approved)", await gw.transact(keys.securityKey, {
    type: "sale", amount: "12.00", customer_vault_id: vaulted.customerVaultId,
    stored_credential_indicator: "used", initiated_by: "customer",
  }));
}

if (approved.transactionId) {
  const today = new Date();
  show("6. subscription from the first sale (expect subscriptionId)", await gw.transact(keys.securityKey, {
    recurring: "add_subscription", source_transaction_id: approved.transactionId,
    plan_payments: "0", plan_amount: "10.00", ...frequencyParams("month", today),
    start_date: gatewayDate(nextBillingDate("month", today)),
  }));
}
```

Run: `bun scripts/probe-gateway.ts`

Record the six results in `docs/gateway-notes.md` under these headings, one or two lines each: "Sale", "Decline trigger", "Add to vault with a sale", "Vault lookup fields", "Saved card sale", "Subscription from a prior sale". Do not paste keys.

Expected: all six behave as labelled. If one does not, stop and report it before Task 7, because the pay flow depends on it. In particular:
- If result 4 has `bin: null`, note it. Phase 4 then charges saved cards without a surcharge, as the spec allows.
- If result 6 is not approved, try the same request with `payment_token` semantics out of the picture by adding `customer_vault_id` from result 3 in place of `source_transaction_id`, record which form works, and use that form in Task 7.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "Add gateway client and record test-account behavior"
```

---

### Task 6: Checkout API

**Files:**
- Create: `src/shared/public.ts`, `tests/api.test.ts`, `tests/helpers.ts`
- Modify: `src/server/app.ts`, `src/server/index.ts`, `tests/health.test.ts`

**Interfaces:**
- Consumes: `parseConfig`, `CheckoutConfig`, `createDb`, `Db`, `newId`, `Gateway`, `VaultCustomer`, `Keys`
- Produces:
  - `type Deps = { db: Db; gateway: Gateway; keysFor: (mode: "test" | "live") => Keys | null }`
  - `createRoutes(deps: Deps)` with the routes below
  - `type SavedCard = { brand: string | null; last4: string; exp: string | null }`
  - `type PublicCheckout = { id: string; mode: "test" | "live"; tokenizationKey: string | null; savedCard: SavedCard | null; charge; fields; content; branding; offerSave: boolean }` (the four config sections typed from `CheckoutConfig`)
  - `toPublicCheckout(id: string, config: CheckoutConfig, tokenizationKey: string | null, savedCard: SavedCard | null): PublicCheckout`
  - `tests/helpers.ts`: `startTestServer(overrides?: Partial<Deps>): { url: string; db: Db; calls: Record<string, string>[]; stop(): void }` and `stubGateway(results?: Partial<GatewayResult>[]): Gateway & { calls: Record<string, string>[] }`

Routes:

| Route | Behavior |
|---|---|
| `POST /api/checkouts` | Validate body with `parseConfig`. 422 `{ errors }` on failure. 201 `{ id, url, config }` on success, `url` is `<origin>/c/<id>`. |
| `GET /api/checkouts` | 200 `{ checkouts: [{ id, url, config, createdAt, updatedAt }] }` |
| `GET /api/checkouts/:id` | 200 `{ id, url, config }` or 404 |
| `PATCH /api/checkouts/:id` | Deep-merge the body into the stored config (objects merge, arrays and scalars replace), re-validate, 422 or 200 `{ id, url, config }`; 404 when missing |
| `GET /api/checkouts/:id/public` | 200 `PublicCheckout` or 404 |

Malformed JSON bodies return 400 `{ error: "Invalid JSON" }`.

- [ ] **Step 1: Write the test helpers**

`tests/helpers.ts`:

```ts
import { createRoutes, type Deps } from "../src/server/app";
import { createDb } from "../src/server/db";
import type { Gateway, GatewayResult } from "../src/server/gateway";

const approved: GatewayResult = {
  status: "approved", code: "100", text: "SUCCESS",
  transactionId: "1000", customerVaultId: null, subscriptionId: null,
};

export function stubGateway(results: Partial<GatewayResult>[] = []) {
  const calls: Record<string, string>[] = [];
  const queue = [...results];
  const gateway = {
    calls,
    async transact(_key: string, params: Record<string, string>) {
      calls.push(params);
      return { ...approved, ...(queue.shift() ?? {}) };
    },
    async getVaultCustomer(_key: string, vaultId: string) {
      return vaultId === "vault_ok" ? { brand: "visa", last4: "1111", exp: "1029", bin: "411111" } : null;
    },
  };
  return gateway as Gateway & { calls: Record<string, string>[] };
}

export function startTestServer(overrides: Partial<Deps> = {}) {
  const db = createDb(":memory:");
  const gateway = stubGateway();
  const deps: Deps = {
    db, gateway,
    keysFor: (mode) => mode === "test" ? { securityKey: "sk", v4Key: "v4", tokenizationKey: "pk_test" } : null,
    ...overrides,
  };
  const server = Bun.serve({ port: 0, routes: createRoutes(deps) });
  return {
    url: server.url.toString().replace(/\/$/, ""),
    db: deps.db,
    calls: (deps.gateway as any).calls as Record<string, string>[],
    stop: () => server.stop(true),
  };
}

export const json = (method: string, body: unknown): RequestInit => ({
  method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});
```

Update `tests/health.test.ts` to use `startTestServer()` in place of `createRoutes({} as never)`.

- [ ] **Step 2: Write the failing tests**

`tests/api.test.ts`:

```ts
import { test, expect, afterEach } from "bun:test";
import { startTestServer, json } from "./helpers";

let s: ReturnType<typeof startTestServer>;
afterEach(() => s?.stop());

const fixed = { name: "Invoice", charge: { type: "fixed", amount: 2500 } };
const create = async (body: unknown = fixed) => {
  const res = await fetch(`${s.url}/api/checkouts`, json("POST", body));
  return { res, data: await res.json() as any };
};

test("create returns id, link and the config with defaults", async () => {
  s = startTestServer();
  const { res, data } = await create();
  expect(res.status).toBe(201);
  expect(data.url).toBe(`${s.url}/c/${data.id}`);
  expect(data.config.branding.layout).toBe("split");
});

test("create rejects invalid config with field errors and bad JSON with 400", async () => {
  s = startTestServer();
  const { res, data } = await create({ name: "x", charge: { type: "fixed", amount: -1 } });
  expect(res.status).toBe(422);
  expect(data.errors[0].field).toBe("charge.amount");
  const bad = await fetch(`${s.url}/api/checkouts`, { method: "POST", body: "{nope" });
  expect(bad.status).toBe(400);
});

test("get, list and 404", async () => {
  s = startTestServer();
  const { data } = await create();
  expect((await (await fetch(`${s.url}/api/checkouts/${data.id}`)).json() as any).config.name).toBe("Invoice");
  expect((await (await fetch(`${s.url}/api/checkouts`)).json() as any).checkouts).toHaveLength(1);
  expect((await fetch(`${s.url}/api/checkouts/co_missing`)).status).toBe(404);
});

test("patch merges objects, replaces arrays and re-validates", async () => {
  s = startTestServer();
  const { data } = await create({ ...fixed, content: { headline: "Pay", blocks: [{ id: "a", text: "One" }] } });
  const ok = await fetch(`${s.url}/api/checkouts/${data.id}`, json("PATCH", {
    branding: { color: "#FF0000" }, content: { blocks: [] },
  }));
  const merged = (await ok.json() as any).config;
  expect(merged.branding.color).toBe("#FF0000");
  expect(merged.branding.layout).toBe("split");
  expect(merged.content.headline).toBe("Pay");
  expect(merged.content.blocks).toEqual([]);
  const bad = await fetch(`${s.url}/api/checkouts/${data.id}`, json("PATCH", { branding: { color: "red" } }));
  expect(bad.status).toBe(422);
});

test("public view has the tokenization key and no secrets or vault id", async () => {
  s = startTestServer();
  const { data } = await create({ ...fixed, customer: { vaultId: "vault_ok", offerSave: true } });
  const res = await fetch(`${s.url}/api/checkouts/${data.id}/public`);
  const text = await res.text();
  const pub = JSON.parse(text);
  expect(pub.tokenizationKey).toBe("pk_test");
  expect(pub.savedCard).toEqual({ brand: "visa", last4: "1111", exp: "1029" });
  expect(pub.offerSave).toBe(true);
  expect(text).not.toContain("vault_ok");
  expect(text).not.toContain('"sk"');
  expect(pub.customer).toBeUndefined();
  expect(pub.name).toBeUndefined();
});

test("public view falls back to new card entry when the vault customer is gone", async () => {
  s = startTestServer();
  const { data } = await create({ ...fixed, customer: { vaultId: "vault_deleted" } });
  const pub = await (await fetch(`${s.url}/api/checkouts/${data.id}/public`)).json() as any;
  expect(pub.savedCard).toBeNull();
});

test("public view reports missing keys with a null tokenization key", async () => {
  s = startTestServer();
  const { data } = await create({ ...fixed, mode: "live" });
  const pub = await (await fetch(`${s.url}/api/checkouts/${data.id}/public`)).json() as any;
  expect(pub.tokenizationKey).toBeNull();
});
```

Run: `bun test tests/api.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

`src/shared/public.ts`:

```ts
import type { CheckoutConfig } from "./config";

export type SavedCard = { brand: string | null; last4: string; exp: string | null };

export type PublicCheckout = {
  id: string;
  mode: CheckoutConfig["mode"];
  tokenizationKey: string | null;
  savedCard: SavedCard | null;
  charge: CheckoutConfig["charge"];
  fields: CheckoutConfig["fields"];
  content: CheckoutConfig["content"];
  branding: CheckoutConfig["branding"];
  offerSave: boolean;
};

export function toPublicCheckout(
  id: string, config: CheckoutConfig, tokenizationKey: string | null, savedCard: SavedCard | null,
): PublicCheckout {
  return {
    id, mode: config.mode, tokenizationKey, savedCard,
    charge: config.charge, fields: config.fields, content: config.content, branding: config.branding,
    offerSave: config.customer.offerSave,
  };
}
```

`src/server/app.ts`:

```ts
import { parseConfig, type CheckoutConfig } from "../shared/config";
import { toPublicCheckout, type SavedCard } from "../shared/public";
import { newId, type Db } from "./db";
import type { Gateway } from "./gateway";
import type { Keys } from "./env";

export type Deps = { db: Db; gateway: Gateway; keysFor: (mode: "test" | "live") => Keys | null };

type Req = Request & { params: Record<string, string> };
const notFound = () => Response.json({ error: "Not found" }, { status: 404 });

async function readJson(req: Request): Promise<{ ok: true; value: unknown } | { ok: false }> {
  try { return { ok: true, value: await req.json() }; } catch { return { ok: false }; }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function deepMerge(base: unknown, patch: unknown): unknown {
  if (!isObject(base) || !isObject(patch)) return patch;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) out[k] = deepMerge(base[k], v);
  return out;
}

export function createRoutes(deps: Deps) {
  const { db, gateway, keysFor } = deps;
  const view = (req: Request, id: string, config: CheckoutConfig) =>
    ({ id, url: `${new URL(req.url).origin}/c/${id}`, config });

  return {
    "/api/health": { GET: () => Response.json({ ok: true }) },

    "/api/checkouts": {
      GET: (req: Request) => Response.json({
        checkouts: db.listCheckouts().map((c) => ({
          ...view(req, c.id, c.config), createdAt: c.createdAt, updatedAt: c.updatedAt,
        })),
      }),
      POST: async (req: Request) => {
        const body = await readJson(req);
        if (!body.ok) return Response.json({ error: "Invalid JSON" }, { status: 400 });
        const parsed = parseConfig(body.value);
        if (!parsed.ok) return Response.json({ errors: parsed.errors }, { status: 422 });
        const id = newId("co");
        db.insertCheckout(id, parsed.config);
        return Response.json(view(req, id, parsed.config), { status: 201 });
      },
    },

    "/api/checkouts/:id": {
      GET: (req: Req) => {
        const row = db.getCheckout(req.params.id!);
        return row ? Response.json(view(req, row.id, row.config)) : notFound();
      },
      PATCH: async (req: Req) => {
        const row = db.getCheckout(req.params.id!);
        if (!row) return notFound();
        const body = await readJson(req);
        if (!body.ok) return Response.json({ error: "Invalid JSON" }, { status: 400 });
        const parsed = parseConfig(deepMerge(row.config, body.value));
        if (!parsed.ok) return Response.json({ errors: parsed.errors }, { status: 422 });
        db.updateCheckout(row.id, parsed.config);
        return Response.json(view(req, row.id, parsed.config));
      },
    },

    "/api/checkouts/:id/public": {
      GET: async (req: Req) => {
        const row = db.getCheckout(req.params.id!);
        if (!row) return notFound();
        const keys = keysFor(row.config.mode);
        let savedCard: SavedCard | null = null;
        if (keys && row.config.customer.vaultId) {
          const c = await gateway.getVaultCustomer(keys.securityKey, row.config.customer.vaultId);
          if (c?.last4) savedCard = { brand: c.brand, last4: c.last4, exp: c.exp };
        }
        return Response.json(toPublicCheckout(row.id, row.config, keys?.tokenizationKey ?? null, savedCard));
      },
    },
  };
}
```

`src/server/index.ts`, replace the `createRoutes({} as never)` call:

```ts
import { mkdirSync } from "node:fs";
import index from "../web/index.html";
import { createRoutes } from "./app";
import { createDb } from "./db";
import { createGateway } from "./gateway";
import { keysFor } from "./env";

mkdirSync("data", { recursive: true });
const deps = { db: createDb("data/checkout.sqlite"), gateway: createGateway(), keysFor };

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  routes: {
    ...createRoutes(deps),
    "/api/*": () => Response.json({ error: "Not found" }, { status: 404 }),
    "/*": index,
  },
  development: { hmr: true, console: true },
});

console.log(`NMI Checkout running at ${server.url}`);
```

- [ ] **Step 4: Verify**

Run: `bun test && bun run typecheck`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "Add checkout API with secrets-free public view"
```

---

### Task 7: Pay endpoint and receipt endpoint

**Files:**
- Create: `src/shared/submission.ts`, `src/server/pay.ts`, `tests/submission.test.ts`, `tests/pay.test.ts`
- Modify: `src/server/app.ts`, `src/shared/public.ts`

**Interfaces:**
- Consumes: everything from Tasks 2 to 6. If the Task 5 probe recorded a different working form for subscriptions, use that form in `subscriptionParams`.
- Produces:
  - `payBodySchema` (zod), `type PayBody`
  - `validateSubmission(config: Pick<CheckoutConfig, "fields" | "content" | "customer">, body: PayBody, hasSavedCard: boolean): FieldError[]`
  - `type PayResponse = { status: "paid"; paymentId: string; receiptUrl: string } | { status: "declined" | "error" | "unknown" | "in_progress"; message: string } | { status: "invalid"; errors: FieldError[] }` (in `src/shared/public.ts`)
  - `type Receipt = { paymentId: string; mode: "test" | "live"; amount: number; cardBrand: string | null; cardLast4: string | null; transactionId: string | null; paidAt: string; headline: string; thankYou: string; branding: CheckoutConfig["branding"]; lines: Totals["lines"]; subscription: { interval: "week" | "month" | "year"; nextBillingDate: string | null; setupFailed: boolean } | null }` (in `src/shared/public.ts`)
  - `handlePay(deps: Deps, checkoutId: string, raw: unknown, ip: string, now?: Date): Promise<{ status: number; body: PayResponse }>`
  - Routes `POST /api/checkouts/:id/pay` and `GET /api/payments/:id/receipt`

Pay request body:

```ts
{
  attemptId: string,            // UUID made by the page, one per attempt. A new one is made after a decline.
  paymentToken?: string,        // from Collect.js
  useSavedCard?: boolean,
  saveCard?: boolean,
  customAmount?: number,        // cents, custom checkouts only
  card?: { brand: string, last4: string },   // display only, from Collect.js
  name: string, email: string, phone: string, company: string,
  billing: { address1, address2, city, state, zip, country },
  shipping: { address1, address2, city, state, zip, country },
  custom: Record<string, string | boolean>,
  consents: string[],           // ids of ticked consents
}
```

HTTP statuses: 200 paid, 402 declined or error, 404 unknown checkout, 409 in progress, 422 invalid, 502 unknown outcome, 503 keys not configured.

- [ ] **Step 1: Write the failing submission tests**

`tests/submission.test.ts`:

```ts
import { test, expect } from "bun:test";
import { payBodySchema, validateSubmission } from "../src/shared/submission";
import { parseConfig } from "../src/shared/config";

const config = (extra: object = {}) => {
  const r = parseConfig({ name: "x", charge: { type: "fixed", amount: 2500 }, ...extra });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.config;
};
const body = (extra: object = {}) => payBodySchema.parse({
  attemptId: crypto.randomUUID(), paymentToken: "tok", name: "Ada Lovelace", email: "ada@example.com", ...extra,
});
const fieldsOf = (errors: { field: string }[]) => errors.map((e) => e.field).sort();

test("a complete submission has no errors", () => {
  expect(validateSubmission(config(), body(), false)).toEqual([]);
});

test("required standard fields", () => {
  const c = config({ fields: { phone: "required", company: "required", billingAddress: "required" } });
  const errors = validateSubmission(c, body({ email: "" }), false);
  expect(fieldsOf(errors)).toEqual([
    "billing.address1", "billing.city", "billing.state", "billing.zip", "company", "email", "phone",
  ]);
});

test("optional fields may be blank but must be valid when present", () => {
  const c = config({ fields: { email: "optional" } });
  expect(validateSubmission(c, body({ email: "" }), false)).toEqual([]);
  expect(fieldsOf(validateSubmission(c, body({ email: "nope" }), false))).toEqual(["email"]);
});

test("name is always required", () => {
  expect(fieldsOf(validateSubmission(config(), body({ name: "  " }), false))).toEqual(["name"]);
});

test("custom fields and consents", () => {
  const c = config({
    fields: { custom: [
      { id: "po", label: "PO number", type: "text", required: true },
      { id: "size", label: "Size", type: "dropdown", options: ["S", "M"], required: true },
      { id: "gift", label: "Gift", type: "checkbox" },
    ] },
    content: { consents: [{ id: "terms", label: "I agree", required: true }] },
  });
  expect(fieldsOf(validateSubmission(c, body(), false))).toEqual(["consents.terms", "custom.po", "custom.size"]);
  expect(fieldsOf(validateSubmission(c, body({ custom: { po: "1", size: "XL" }, consents: ["terms"] }), false)))
    .toEqual(["custom.size"]);
  expect(validateSubmission(c, body({ custom: { po: "1", size: "M", gift: true }, consents: ["terms"] }), false)).toEqual([]);
});

test("payment method", () => {
  expect(fieldsOf(validateSubmission(config(), body({ paymentToken: undefined }), false))).toEqual(["payment"]);
  expect(fieldsOf(validateSubmission(config(), body({ paymentToken: undefined, useSavedCard: true }), false))).toEqual(["payment"]);
  expect(validateSubmission(config(), body({ paymentToken: undefined, useSavedCard: true }), true)).toEqual([]);
});

test("attemptId must be a uuid", () => {
  expect(payBodySchema.safeParse({ attemptId: "1", name: "A" }).success).toBe(false);
});
```

Run: `bun test tests/submission.test.ts`
Expected: FAIL.

- [ ] **Step 2: Implement `src/shared/submission.ts`**

```ts
import { z } from "zod";
import type { CheckoutConfig, FieldError, FieldMode } from "./config";

const text = (max: number) => z.string().trim().max(max).default("");
const address = z.object({
  address1: text(100), address2: text(100), city: text(60),
  state: text(40), zip: text(20), country: text(2),
}).default({});

export const payBodySchema = z.object({
  attemptId: z.string().uuid(),
  paymentToken: z.string().min(1).max(200).optional(),
  useSavedCard: z.boolean().default(false),
  saveCard: z.boolean().default(false),
  customAmount: z.number().optional(),
  card: z.object({ brand: z.string().max(20), last4: z.string().regex(/^\d{4}$/) }).optional(),
  name: text(100), email: text(200), phone: text(40), company: text(100),
  billing: address, shipping: address,
  custom: z.record(z.string(), z.union([z.string().max(500), z.boolean()])).default({}),
  consents: z.array(z.string().max(40)).max(10).default([]),
});
export type PayBody = z.infer<typeof payBodySchema>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^[+()\-.\s\d]{7,}$/;

export function validateSubmission(
  config: Pick<CheckoutConfig, "fields" | "content" | "customer">,
  body: PayBody,
  hasSavedCard: boolean,
): FieldError[] {
  const errors: FieldError[] = [];
  const add = (field: string, message: string) => errors.push({ field, message });
  const check = (mode: FieldMode, field: string, value: string, label: string, pattern?: RegExp) => {
    if (mode === "off") return;
    if (!value) { if (mode === "required") add(field, `Enter your ${label}`); return; }
    if (pattern && !pattern.test(value)) add(field, `Enter a valid ${label}`);
  };

  if (!body.name) add("name", "Enter the name on the card");
  check(config.fields.email, "email", body.email, "email address", EMAIL);
  check(config.fields.phone, "phone", body.phone, "phone number", PHONE);
  check(config.fields.company, "company", body.company, "company name");

  for (const kind of ["billing", "shipping"] as const) {
    const mode = config.fields[`${kind}Address`];
    if (mode === "off") continue;
    const a = body[kind];
    const started = Boolean(a.address1 || a.city || a.state || a.zip);
    if (mode === "optional" && !started) continue;
    if (!a.address1) add(`${kind}.address1`, "Enter a street address");
    if (!a.city) add(`${kind}.city`, "Enter a city");
    if (!a.state) add(`${kind}.state`, "Choose a state");
    if (!a.zip) add(`${kind}.zip`, "Enter a ZIP code");
  }

  for (const f of config.fields.custom) {
    const v = body.custom[f.id];
    if (f.type === "checkbox") {
      if (f.required && v !== true) add(`custom.${f.id}`, "This box must be checked");
      continue;
    }
    const s = typeof v === "string" ? v.trim() : "";
    if (!s) { if (f.required) add(`custom.${f.id}`, `Enter ${f.label}`); continue; }
    if (f.type === "dropdown" && !f.options.includes(s)) add(`custom.${f.id}`, "Choose one of the options");
  }

  for (const c of config.content.consents) {
    if (c.required && !body.consents.includes(c.id)) add(`consents.${c.id}`, "Please check this box to continue");
  }

  const token = Boolean(body.paymentToken);
  const saved = body.useSavedCard && hasSavedCard;
  if (token === saved) add("payment", "Enter your card details");

  return errors;
}
```

Run: `bun test tests/submission.test.ts`
Expected: PASS.

- [ ] **Step 3: Write the failing pay tests**

`tests/pay.test.ts`:

```ts
import { test, expect, afterEach } from "bun:test";
import { startTestServer, stubGateway, json } from "./helpers";
import { GatewayUnreachable } from "../src/server/gateway";

let s: ReturnType<typeof startTestServer>;
afterEach(() => s?.stop());

async function checkout(config: object) {
  const res = await fetch(`${s.url}/api/checkouts`, json("POST", { name: "x", ...config }));
  return (await res.json() as any).id as string;
}
const attempt = () => crypto.randomUUID();
const base = (extra: object = {}) => ({
  attemptId: attempt(), paymentToken: "tok_1", name: "Ada Lovelace", email: "ada@example.com",
  card: { brand: "visa", last4: "1111" }, ...extra,
});
const pay = async (id: string, body: object) => {
  const res = await fetch(`${s.url}/api/checkouts/${id}/pay`, json("POST", body));
  return { status: res.status, data: await res.json() as any };
};

test("fixed amount sale uses the stored amount and the token", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 2500, description: "Invoice 7" } });
  const r = await pay(id, base({ amount: 1, customAmount: 1 }));
  expect(r.status).toBe(200);
  expect(r.data.status).toBe("paid");
  expect(r.data.receiptUrl).toBe(`/c/${id}/success?payment=${r.data.paymentId}`);
  expect(s.calls).toHaveLength(1);
  expect(s.calls[0]).toMatchObject({
    type: "sale", amount: "25.00", payment_token: "tok_1",
    first_name: "Ada", last_name: "Lovelace", email: "ada@example.com", orderid: r.data.paymentId,
  });
});

test("items send tax and shipping", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "items", items: [{ name: "Mug", unitAmount: 1200, quantity: 2 }], tax: 198, shipping: 500 } });
  await pay(id, base());
  expect(s.calls[0]).toMatchObject({ amount: "30.98", tax: "1.98", shipping: "5.00" });
});

test("custom amount is validated on the server", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "custom", minimum: 500 } });
  expect((await pay(id, base({ customAmount: 499 }))).status).toBe(422);
  expect((await pay(id, base({ customAmount: 12.5 }))).status).toBe(422);
  expect((await pay(id, base())).status).toBe(422);
  expect(s.calls).toHaveLength(0);
  const ok = await pay(id, base({ customAmount: 1234 }));
  expect(ok.status).toBe(200);
  expect(s.calls[0]!.amount).toBe("12.34");
});

test("billing, shipping and custom fields map to gateway names", async () => {
  s = startTestServer();
  const id = await checkout({
    charge: { type: "fixed", amount: 100 },
    fields: { billingAddress: "required", shippingAddress: "required", phone: "optional",
      custom: [{ id: "po", label: "PO", type: "text" }, { id: "gift", label: "Gift", type: "checkbox" }] },
  });
  const addr = { address1: "1 Main St", city: "Austin", state: "TX", zip: "78701", country: "US" };
  await pay(id, base({ billing: addr, shipping: addr, custom: { po: "PO-9", gift: true } }));
  expect(s.calls[0]).toMatchObject({
    address1: "1 Main St", city: "Austin", state: "TX", zip: "78701", country: "US",
    shipping_firstname: "Ada", shipping_lastname: "Lovelace", shipping_address1: "1 Main St", shipping_zip: "78701",
    merchant_defined_field_1: "PO-9", merchant_defined_field_2: "yes",
  });
});

test("invalid submissions return field errors and never reach the gateway", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 100 } });
  const r = await pay(id, base({ email: "" }));
  expect(r.status).toBe(422);
  expect(r.data).toEqual({ status: "invalid", errors: [{ field: "email", message: "Enter your email address" }] });
  expect(s.calls).toHaveLength(0);
});

test("declines return a customer message and a new attempt can succeed", async () => {
  const gateway = stubGateway([{ status: "declined", code: "202", text: "DECLINE" }]);
  s = startTestServer({ gateway });
  const id = await checkout({ charge: { type: "fixed", amount: 100 } });
  const first = await pay(id, base());
  expect(first.status).toBe(402);
  expect(first.data).toEqual({ status: "declined", message: "Your card has insufficient funds. Try a different card." });
  expect((await pay(id, base())).status).toBe(200);
});

test("the same attempt is charged once", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 100 } });
  const body = base();
  const [a, b] = await Promise.all([pay(id, body), pay(id, body)]);
  const c = await pay(id, body);
  expect(s.calls).toHaveLength(1);
  const paid = [a, b, c].filter((r) => r.data.status === "paid");
  expect(paid.length).toBeGreaterThanOrEqual(2);
  expect(new Set(paid.map((r) => r.data.paymentId)).size).toBe(1);
  for (const r of [a, b, c]) expect(["paid", "in_progress"]).toContain(r.data.status);
});

test("an unreachable gateway reports an unknown outcome and blocks a retry of that attempt", async () => {
  const gateway = stubGateway();
  gateway.transact = async () => { throw new GatewayUnreachable("timeout"); };
  s = startTestServer({ gateway });
  const id = await checkout({ charge: { type: "fixed", amount: 100 } });
  const body = base();
  const r = await pay(id, body);
  expect(r.status).toBe(502);
  expect(r.data.status).toBe("unknown");
  expect(r.data.message).toBe("We couldn't confirm whether your payment went through. Please contact the merchant before trying again.");
  expect((await pay(id, body)).data.status).toBe("unknown");
});

test("save card adds to the vault with stored credential fields", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 100 }, customer: { offerSave: true } });
  await pay(id, base({ saveCard: true }));
  expect(s.calls[0]).toMatchObject({ customer_vault: "add_customer", stored_credential_indicator: "stored", initiated_by: "customer" });
});

test("save card is ignored when the merchant did not offer it", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 100 } });
  await pay(id, base({ saveCard: true }));
  expect(s.calls[0]!.customer_vault).toBeUndefined();
});

test("saved card sale uses the vault id and no token", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 100 }, customer: { vaultId: "vault_ok" } });
  const r = await pay(id, { attemptId: attempt(), useSavedCard: true, name: "Ada Lovelace", email: "ada@example.com" });
  expect(r.status).toBe(200);
  expect(s.calls[0]).toMatchObject({ customer_vault_id: "vault_ok", stored_credential_indicator: "used", initiated_by: "customer" });
  expect(s.calls[0]!.payment_token).toBeUndefined();
  const receipt = await (await fetch(`${s.url}/api/payments/${r.data.paymentId}/receipt`)).json() as any;
  expect(receipt.cardLast4).toBe("1111");
});

test("saved card is refused when the vault customer is gone", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 100 }, customer: { vaultId: "vault_deleted" } });
  const r = await pay(id, { attemptId: attempt(), useSavedCard: true, name: "Ada", email: "ada@example.com" });
  expect(r.status).toBe(422);
  expect(s.calls).toHaveLength(0);
});

test("subscription charges today, then creates the subscription from that sale", async () => {
  const gateway = stubGateway([{ transactionId: "555" }, { subscriptionId: "sub_9" }]);
  s = startTestServer({ gateway });
  const id = await checkout({ charge: { type: "subscription", amount: 1900, interval: "month", payments: 12 } });
  const r = await pay(id, base());
  expect(r.status).toBe(200);
  expect(gateway.calls).toHaveLength(2);
  expect(gateway.calls[0]).toMatchObject({ type: "sale", amount: "19.00", stored_credential_indicator: "stored" });
  expect(gateway.calls[1]).toMatchObject({
    recurring: "add_subscription", source_transaction_id: "555",
    plan_payments: "11", plan_amount: "19.00", month_frequency: "1",
  });
  expect(gateway.calls[1]!.start_date).toMatch(/^\d{8}$/);
  expect(gateway.calls[1]!.type).toBeUndefined();
  const receipt = await (await fetch(`${s.url}/api/payments/${r.data.paymentId}/receipt`)).json() as any;
  expect(receipt.subscription).toMatchObject({ interval: "month", setupFailed: false });
  expect(receipt.subscription.nextBillingDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});

test("a single-payment subscription makes no subscription call", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "subscription", amount: 1900, interval: "year", payments: 1 } });
  await pay(id, base());
  expect(s.calls).toHaveLength(1);
});

test("a failed subscription setup still reports the payment as paid", async () => {
  const gateway = stubGateway([{ transactionId: "555" }, { status: "error", text: "Plan error" }]);
  s = startTestServer({ gateway });
  const id = await checkout({ charge: { type: "subscription", amount: 1900, interval: "week" } });
  const r = await pay(id, base());
  expect(r.data.status).toBe("paid");
  const receipt = await (await fetch(`${s.url}/api/payments/${r.data.paymentId}/receipt`)).json() as any;
  expect(receipt.subscription.setupFailed).toBe(true);
});

test("missing keys, unknown checkout and unpaid receipts", async () => {
  s = startTestServer();
  const live = await checkout({ mode: "live", charge: { type: "fixed", amount: 100 } });
  expect((await pay(live, base())).status).toBe(503);
  expect((await pay("co_missing", base())).status).toBe(404);
  expect((await fetch(`${s.url}/api/payments/pay_missing/receipt`)).status).toBe(404);
});

test("receipt has display data and no internal ids", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 2500, description: "Invoice 7" }, content: { headline: "Acme", thankYou: "Cheers" } });
  const r = await pay(id, base());
  const receipt = await (await fetch(`${s.url}/api/payments/${r.data.paymentId}/receipt`)).json() as any;
  expect(receipt).toMatchObject({
    amount: 2500, cardBrand: "visa", cardLast4: "1111", transactionId: "1000",
    headline: "Acme", thankYou: "Cheers", mode: "test", subscription: null,
    lines: [{ label: "Invoice 7", amount: 2500 }],
  });
  expect(receipt.attemptId).toBeUndefined();
});
```

Run: `bun test tests/pay.test.ts`
Expected: FAIL.

- [ ] **Step 4: Implement**

Add to `src/shared/public.ts`:

```ts
import type { FieldError } from "./config";
import type { Totals } from "./amount";

export type PayResponse =
  | { status: "paid"; paymentId: string; receiptUrl: string }
  | { status: "declined" | "error" | "unknown" | "in_progress"; message: string }
  | { status: "invalid"; errors: FieldError[] };

export type Receipt = {
  paymentId: string;
  mode: CheckoutConfig["mode"];
  amount: number;
  cardBrand: string | null;
  cardLast4: string | null;
  transactionId: string | null;
  paidAt: string;
  headline: string;
  thankYou: string;
  branding: CheckoutConfig["branding"];
  lines: Totals["lines"];
  subscription: { interval: "week" | "month" | "year"; nextBillingDate: string | null; setupFailed: boolean } | null;
};
```

`src/server/pay.ts`:

```ts
import type { CheckoutConfig } from "../shared/config";
import { AmountError, computeTotals, toGatewayAmount, type Totals } from "../shared/amount";
import { frequencyParams, gatewayDate, nextBillingDate } from "../shared/schedule";
import { payBodySchema, validateSubmission, type PayBody } from "../shared/submission";
import type { PayResponse } from "../shared/public";
import { customerMessage, GatewayUnreachable } from "./gateway";
import { newId, type PaymentRow } from "./db";
import type { Deps } from "./app";

const UNKNOWN = "We couldn't confirm whether your payment went through. Please contact the merchant before trying again.";
const IN_PROGRESS = "This payment is already being processed.";

type Result = { status: number; body: PayResponse };

function splitName(name: string): [string, string] {
  const parts = name.trim().split(/\s+/);
  return [parts[0] ?? "", parts.slice(1).join(" ")];
}

function replay(checkoutId: string, p: PaymentRow): Result {
  switch (p.status) {
    case "paid":
      return { status: 200, body: { status: "paid", paymentId: p.id, receiptUrl: `/c/${checkoutId}/success?payment=${p.id}` } };
    case "failed":
      return { status: 402, body: { status: "declined", message: p.message ?? "Your card was declined." } };
    case "unknown":
      return { status: 502, body: { status: "unknown", message: UNKNOWN } };
    case "pending":
      return { status: 409, body: { status: "in_progress", message: IN_PROGRESS } };
  }
}

export function saleParams(
  config: CheckoutConfig, body: PayBody, totals: Totals, paymentId: string, ip: string, useSaved: boolean,
): Record<string, string> {
  const [first, last] = splitName(body.name);
  const p: Record<string, string> = {
    type: "sale",
    amount: toGatewayAmount(totals.total),
    orderid: paymentId,
    order_description: config.content.headline || config.name,
    first_name: first, last_name: last,
    email: body.email, phone: body.phone, company: body.company,
    ipaddress: ip,
  };
  if (totals.tax) p.tax = toGatewayAmount(totals.tax);
  if (totals.shipping) p.shipping = toGatewayAmount(totals.shipping);

  if (config.fields.billingAddress !== "off") {
    const b = body.billing;
    Object.assign(p, { address1: b.address1, address2: b.address2, city: b.city, state: b.state, zip: b.zip, country: b.country || "US" });
  }
  if (config.fields.shippingAddress !== "off" && body.shipping.address1) {
    const a = body.shipping;
    Object.assign(p, {
      shipping_firstname: first, shipping_lastname: last,
      shipping_address1: a.address1, shipping_address2: a.address2, shipping_city: a.city,
      shipping_state: a.state, shipping_zip: a.zip, shipping_country: a.country || "US",
    });
  }
  config.fields.custom.forEach((f, i) => {
    const v = body.custom[f.id];
    if (v === undefined || v === "") return;
    p[`merchant_defined_field_${i + 1}`] = typeof v === "boolean" ? (v ? "yes" : "no") : v;
  });

  const storing = (config.customer.offerSave && body.saveCard) || config.charge.type === "subscription";
  if (useSaved) {
    Object.assign(p, { customer_vault_id: config.customer.vaultId!, stored_credential_indicator: "used", initiated_by: "customer" });
  } else {
    p.payment_token = body.paymentToken!;
    if (storing) Object.assign(p, { stored_credential_indicator: "stored", initiated_by: "customer" });
    if (config.customer.offerSave && body.saveCard) p.customer_vault = "add_customer";
  }
  return p;
}

export function subscriptionParams(
  charge: Extract<CheckoutConfig["charge"], { type: "subscription" }>,
  body: PayBody, transactionId: string, paymentId: string, now: Date,
): Record<string, string> {
  const [first, last] = splitName(body.name);
  return {
    recurring: "add_subscription",
    source_transaction_id: transactionId,
    plan_payments: String(charge.payments === 0 ? 0 : charge.payments - 1),
    plan_amount: toGatewayAmount(charge.amount),
    ...frequencyParams(charge.interval, now),
    start_date: gatewayDate(nextBillingDate(charge.interval, now)),
    orderid: paymentId,
    first_name: first, last_name: last, email: body.email,
  };
}

export async function handlePay(
  deps: Deps, checkoutId: string, raw: unknown, ip: string, now: Date = new Date(),
): Promise<Result> {
  const { db, gateway } = deps;
  const row = db.getCheckout(checkoutId);
  if (!row) return { status: 404, body: { status: "error", message: "This checkout isn't available." } };
  const config = row.config;

  const keys = deps.keysFor(config.mode);
  if (!keys) return { status: 503, body: { status: "error", message: "This checkout isn't able to take payments right now." } };

  const parsed = payBodySchema.safeParse(raw);
  if (!parsed.success) {
    return { status: 422, body: { status: "invalid", errors: parsed.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })) } };
  }
  const body = parsed.data;

  const existing = db.getPaymentByAttempt(body.attemptId);
  if (existing) return replay(checkoutId, existing);

  const vault = body.useSavedCard && config.customer.vaultId
    ? await gateway.getVaultCustomer(keys.securityKey, config.customer.vaultId)
    : null;
  const useSaved = Boolean(vault?.last4);

  const errors = validateSubmission(config, body, useSaved);
  let totals: Totals | null = null;
  try {
    totals = computeTotals(config.charge, body.customAmount);
  } catch (e) {
    if (!(e instanceof AmountError)) throw e;
    errors.push({ field: "customAmount", message: e.message });
  }
  if (errors.length || !totals) return { status: 422, body: { status: "invalid", errors } };

  const paymentId = newId("pay");
  const inserted = db.insertPayment({
    id: paymentId, checkoutId, attemptId: body.attemptId, amount: totals.total,
    cardBrand: useSaved ? vault!.brand : body.card?.brand ?? null,
    cardLast4: useSaved ? vault!.last4 : body.card?.last4 ?? null,
  });
  if (!inserted) return replay(checkoutId, db.getPaymentByAttempt(body.attemptId)!);

  let sale;
  try {
    sale = await gateway.transact(keys.securityKey, saleParams(config, body, totals, paymentId, ip, useSaved));
  } catch (e) {
    if (!(e instanceof GatewayUnreachable)) throw e;
    console.error(`[pay] ${paymentId} gateway unreachable: ${e.message}`);
    db.updatePayment(paymentId, { status: "unknown", message: UNKNOWN });
    return { status: 502, body: { status: "unknown", message: UNKNOWN } };
  }

  if (sale.status !== "approved") {
    const message = customerMessage(sale);
    console.error(`[pay] ${paymentId} ${sale.status} code=${sale.code} text=${sale.text}`);
    db.updatePayment(paymentId, { status: "failed", message, transactionId: sale.transactionId });
    return { status: 402, body: { status: sale.status === "declined" ? "declined" : "error", message } };
  }

  const patch: Parameters<typeof db.updatePayment>[1] = { status: "paid", transactionId: sale.transactionId };

  if (config.charge.type === "subscription" && config.charge.payments !== 1) {
    patch.nextBillingDate = nextBillingDate(config.charge.interval, now).toISOString().slice(0, 10);
    try {
      const sub = await gateway.transact(keys.securityKey,
        subscriptionParams(config.charge, body, sale.transactionId ?? "", paymentId, now));
      if (sub.status === "approved") patch.subscriptionId = sub.subscriptionId;
      else patch.subscriptionError = sub.text || "Subscription setup failed";
    } catch (e) {
      patch.subscriptionError = e instanceof Error ? e.message : "Subscription setup failed";
    }
    if (patch.subscriptionError) console.error(`[pay] ${paymentId} subscription setup failed: ${patch.subscriptionError}`);
  }

  db.updatePayment(paymentId, patch);
  return replay(checkoutId, db.getPayment(paymentId)!);
}
```

Add to the route table in `src/server/app.ts` (and add the imports `handlePay` from `./pay`, `computeTotals` from `../shared/amount`, `type Receipt` from `../shared/public`):

```ts
    "/api/checkouts/:id/pay": {
      POST: async (req: Req) => {
        const body = await readJson(req);
        if (!body.ok) return Response.json({ error: "Invalid JSON" }, { status: 400 });
        const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
        const r = await handlePay(deps, req.params.id!, body.value, ip);
        return Response.json(r.body, { status: r.status });
      },
    },

    "/api/payments/:id/receipt": {
      GET: (req: Req) => {
        const p = db.getPayment(req.params.id!);
        const row = p && p.status === "paid" ? db.getCheckout(p.checkoutId) : null;
        if (!p || !row) return notFound();
        const { charge, content, branding, mode } = row.config;
        const receipt: Receipt = {
          paymentId: p.id, mode, amount: p.amount,
          cardBrand: p.cardBrand, cardLast4: p.cardLast4, transactionId: p.transactionId, paidAt: p.createdAt,
          headline: content.headline, thankYou: content.thankYou, branding,
          lines: computeTotals(charge, charge.type === "custom" ? p.amount : undefined).lines,
          subscription: charge.type === "subscription"
            ? { interval: charge.interval, nextBillingDate: p.nextBillingDate, setupFailed: Boolean(p.subscriptionError) }
            : null,
        };
        return Response.json(receipt);
      },
    },
```

Note for the implementer: `handlePay` imports the `Deps` type from `./app` and `app.ts` imports `handlePay` from `./pay`. The `Deps` import is type-only, so there is no runtime cycle. Keep it `import type`.

- [ ] **Step 5: Verify**

Run: `bun test && bun run typecheck`
Expected: all PASS.

- [ ] **Step 6: Commit**

```bash
git add -A && git commit -m "Add pay and receipt endpoints"
```

---

## UI tasks

Tasks 8 to 12 build the page. Logic that can be wrong in a testable way (theme mapping, the Collect.js hook, the form state reducer) is given as code. Markup and CSS are specified by structure, behavior and acceptance checks instead of full listings, because visual work is settled by looking at it in the browser. Each UI task ends with checks in a running browser at 1440px and 390px wide.

Design direction for all UI tasks (this is a leadership pitch, so the bar is "would not look out of place next to Stripe Checkout"):
- Restrained and typographic. Generous spacing on an 8px grid, one accent color (the merchant's), neutral grays derived for the theme.
- Type scale: 13px labels and helper text, 15px inputs and body, 17px section titles, 28 to 40px for the amount. Tabular numerals for every amount.
- Inputs are 44px tall with a 1px border, a 3px accent focus ring at 25% opacity, and floating errors that do not shift layout.
- Motion is short and purposeful: 150 to 200ms ease-out for state changes, and totals count to their new value. Honor `prefers-reduced-motion`.
- No em dashes in any copy.

### Task 8: Page shell, theme, layouts and summary

**Files:**
- Create: `src/web/checkout/theme.ts`, `tests/theme.test.ts`, `src/web/checkout/CheckoutPage.tsx`, `src/web/checkout/Summary.tsx`, `src/web/checkout/Unavailable.tsx`, `src/web/checkout/api.ts`, `src/web/styles/tokens.css`, `src/web/styles/checkout.css`
- Modify: `src/web/App.tsx`, `src/web/index.html`

**Interfaces:**
- Consumes: `PublicCheckout`, `computeTotals`, `formatMoney`, `Totals`
- Produces:
  - `themeVars(branding: PublicCheckout["branding"]): Record<string, string>` (CSS custom properties)
  - `readableOn(hex: string): "#FFFFFF" | "#111111"`
  - `googleFontUrl(font: string): string`
  - `fetchPublicCheckout(id: string): Promise<PublicCheckout | null>` in `api.ts`
  - `<CheckoutPage checkout={PublicCheckout} preview?: boolean />` (the builder reuses this in phase 2 with `preview`)
  - `<Summary checkout totals customAmountSlot?: ReactNode />`
  - `<Unavailable />`

- [ ] **Step 1: Write the failing theme tests**

`tests/theme.test.ts`:

```ts
import { test, expect } from "bun:test";
import { themeVars, readableOn, googleFontUrl } from "../src/web/checkout/theme";

const branding = { logo: null, color: "#0B5FFF", font: "Inter", corners: "rounded", theme: "light", layout: "split" } as const;

test("text color on the brand color stays readable", () => {
  expect(readableOn("#0B5FFF")).toBe("#FFFFFF");
  expect(readableOn("#FFE066")).toBe("#111111");
  expect(readableOn("#000000")).toBe("#FFFFFF");
  expect(readableOn("#FFFFFF")).toBe("#111111");
});

test("theme variables", () => {
  const v = themeVars(branding);
  expect(v["--brand"]).toBe("#0B5FFF");
  expect(v["--on-brand"]).toBe("#FFFFFF");
  expect(v["--radius"]).toBe("8px");
  expect(v["--font"]).toContain("Inter");
  expect(themeVars({ ...branding, corners: "sharp" })["--radius"]).toBe("2px");
  expect(themeVars({ ...branding, corners: "pill" })["--radius"]).toBe("14px");
  expect(themeVars({ ...branding, corners: "pill" })["--radius-button"]).toBe("999px");
  expect(themeVars({ ...branding, theme: "dark" })["--bg"]).not.toBe(v["--bg"]);
});

test("google font url encodes the family", () => {
  expect(googleFontUrl("Source Serif 4")).toBe("https://fonts.googleapis.com/css2?family=Source+Serif+4:wght@400;500;600&display=swap");
});
```

Run: `bun test tests/theme.test.ts`
Expected: FAIL.

- [ ] **Step 2: Implement `src/web/checkout/theme.ts`**

```ts
import type { PublicCheckout } from "../../shared/public";

type Branding = PublicCheckout["branding"];

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function readableOn(hex: string): "#FFFFFF" | "#111111" {
  const l = luminance(hex);
  const withWhite = 1.05 / (l + 0.05);
  const withDark = (l + 0.05) / (luminance("#111111") + 0.05);
  return withWhite >= withDark ? "#FFFFFF" : "#111111";
}

const SERIF = new Set(["Source Serif 4"]);
const RADIUS = { sharp: "2px", rounded: "8px", pill: "14px" } as const;
const LIGHT = { "--bg": "#FFFFFF", "--surface": "#F6F7F9", "--text": "#111418", "--muted": "#5E6772", "--border": "#D9DEE5", "--danger": "#C4281C" };
const DARK = { "--bg": "#0F1216", "--surface": "#171B21", "--text": "#F2F4F7", "--muted": "#9AA4B2", "--border": "#2B323C", "--danger": "#FF7A6E" };

export function themeVars(b: Branding): Record<string, string> {
  return {
    ...(b.theme === "dark" ? DARK : LIGHT),
    "--brand": b.color,
    "--on-brand": readableOn(b.color),
    "--radius": RADIUS[b.corners],
    "--radius-button": b.corners === "pill" ? "999px" : RADIUS[b.corners],
    "--font": `"${b.font}", ${SERIF.has(b.font) ? "Georgia, serif" : "system-ui, sans-serif"}`,
  };
}

export function googleFontUrl(font: string): string {
  return `https://fonts.googleapis.com/css2?family=${font.replace(/ /g, "+")}:wght@400;500;600&display=swap`;
}
```

Run: `bun test tests/theme.test.ts`
Expected: PASS.

- [ ] **Step 3: Routing and data loading**

`src/web/checkout/api.ts`:

```ts
import type { PublicCheckout, PayResponse, Receipt } from "../../shared/public";

export async function fetchPublicCheckout(id: string): Promise<PublicCheckout | null> {
  const res = await fetch(`/api/checkouts/${encodeURIComponent(id)}/public`);
  return res.ok ? res.json() : null;
}

export async function fetchReceipt(paymentId: string): Promise<Receipt | null> {
  const res = await fetch(`/api/payments/${encodeURIComponent(paymentId)}/receipt`);
  return res.ok ? res.json() : null;
}

export async function submitPayment(id: string, body: unknown): Promise<PayResponse> {
  try {
    const res = await fetch(`/api/checkouts/${encodeURIComponent(id)}/pay`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    return await res.json();
  } catch {
    return { status: "unknown", message: "We couldn't confirm whether your payment went through. Please contact the merchant before trying again." };
  }
}
```

`src/web/App.tsx` routes by `location.pathname`:
- `/c/:id/success` renders the receipt route (a placeholder `<main>` until Task 11 replaces it).
- `/c/:id` loads the checkout with `fetchPublicCheckout`, shows a skeleton of the chosen layout while loading (not a spinner), then `<CheckoutPage>`. A null result renders `<Unavailable />`.
- Any other path renders a minimal "NMI Checkout" page (phase 2 replaces it with the checkout list).

`CheckoutPage` applies `themeVars(checkout.branding)` as inline style on its root element, sets `data-layout` and `data-theme` attributes, and adds a `<link rel="stylesheet">` for `googleFontUrl(branding.font)` to `document.head` in an effect (removing it on unmount). It sets `document.title` to the headline, or "Checkout" when there is none.

- [ ] **Step 4: Layouts and summary**

Structure inside `CheckoutPage` (form sections are empty slots until Tasks 9 and 10):

```
<div class="checkout" data-layout data-theme style={themeVars}>
  {mode === "test" && <div class="test-ribbon">Test mode</div>}
  <aside class="checkout-summary">   logo, headline, description, <Summary/>
  <main class="checkout-form">       contact, address, custom fields, payment, blocks, consents, pay button, links, "Powered by NMI"
</div>
```

Layout rules in `checkout.css`:
- `split`: two columns at 900px and wider. The summary column has the brand color as background with `--on-brand` text and is sticky. The form column is `--bg`. Content in each column is capped at 440px and the pair is centered.
- `centered`: one 480px card on a `--surface` page, summary on top, hairline divider, form below.
- `compact`: one 400px card. The summary shows only the headline and one line, and the amount appears in the pay button.
- Below 900px all three are a single column. The summary becomes a bar at the top showing the total with a "Details" toggle that expands the lines (use `<details>` so it works without script state).

`Summary` by charge type:
- `fixed`: description and the amount in large type.
- `items`: each line with `detail` in muted text, then Subtotal, Tax and Shipping rows (omit a row that is zero), then Total.
- `custom`: the description and the `customAmountSlot` (Task 9 supplies the amount input). Before a valid amount is entered, leave the total position empty (no dash or zero placeholder).
- `subscription`: the amount with "per week", "per month" or "per year", and a muted line "Then {amount} every {interval}" plus, when `payments > 0`, "for {payments} payments in total".

`Unavailable`: a centered card on a neutral page, heading "This checkout isn't available", body "The link may be wrong or the checkout may have been removed. Contact the business that sent it to you." No brand styling.

When `checkout.tokenizationKey` is null, `CheckoutPage` renders the summary and, in place of the form, the message "This checkout isn't able to take payments right now."

- [ ] **Step 5: Verify in the browser**

Run `bun run dev`. Create one checkout per charge type and per layout:

```bash
curl -s -X POST localhost:3000/api/checkouts -H 'Content-Type: application/json' -d '{
  "name":"Order","charge":{"type":"items","items":[{"name":"Ceramic mug","unitAmount":1800,"quantity":2},{"name":"Tote bag","unitAmount":2400,"quantity":1}],"tax":495,"shipping":600},
  "content":{"headline":"Fernwood Goods","description":"Order 1042"},"branding":{"color":"#1F4D3A","layout":"split"}}'
```

Check each at 1440px and 390px: correct totals, readable text on a dark and a light brand color (`#1F4D3A`, `#FFE066`), dark theme, all three corner styles, the test ribbon, the mobile total bar, and `/c/co_missing` showing the unavailable page. Check a 120-character headline and a 50-item order do not break the layout.

Run: `bun test && bun run typecheck`

- [ ] **Step 6: Commit**

```bash
git add -A && git commit -m "Add checkout page shell, theming, layouts and summary"
```

---

### Task 9: Form fields and validation

**Files:**
- Create: `src/web/checkout/formState.ts`, `tests/formState.test.ts`, `src/web/checkout/Field.tsx`, `src/web/checkout/ContactFields.tsx`, `src/web/checkout/AddressFields.tsx`, `src/web/checkout/CustomFields.tsx`, `src/web/checkout/AmountInput.tsx`, `src/web/checkout/Consents.tsx`, `src/web/checkout/states.ts`
- Modify: `src/web/checkout/CheckoutPage.tsx`, `src/web/styles/checkout.css`

**Interfaces:**
- Consumes: `PublicCheckout`, `PayBody`, `validateSubmission`, `parseAmountInput`, `computeTotals`
- Produces:
  - `type FormValues = { name: string; email: string; phone: string; company: string; billing: Address; shipping: Address; shippingSameAsBilling: boolean; custom: Record<string, string | boolean>; consents: string[]; amountText: string; saveCard: boolean; useSavedCard: boolean }`
  - `initialValues(checkout: PublicCheckout): FormValues`
  - `toPayBody(values: FormValues, checkout: PublicCheckout, extra: { attemptId: string; paymentToken?: string; card?: { brand: string; last4: string } }): object`
  - `fieldErrors(values: FormValues, checkout: PublicCheckout): Record<string, string>` (keyed by the same field paths the server uses, plus `customAmount`; excludes `payment`)
  - `US_STATES: { code: string; name: string }[]`

- [ ] **Step 1: Write the failing tests**

`tests/formState.test.ts`:

```ts
import { test, expect } from "bun:test";
import { initialValues, toPayBody, fieldErrors } from "../src/web/checkout/formState";
import { parseConfig } from "../src/shared/config";
import { toPublicCheckout } from "../src/shared/public";
import { payBodySchema } from "../src/shared/submission";

const checkout = (extra: object, savedCard: any = null) => {
  const r = parseConfig({ name: "x", charge: { type: "fixed", amount: 100 }, ...extra });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return toPublicCheckout("co_1", r.config, "pk", savedCard);
};
const attemptId = crypto.randomUUID();

test("initial values preselect a saved card and the first preset", () => {
  expect(initialValues(checkout({}, { brand: "visa", last4: "1111", exp: "1029" })).useSavedCard).toBe(true);
  expect(initialValues(checkout({})).useSavedCard).toBe(false);
  expect(initialValues(checkout({ charge: { type: "custom", minimum: 500, presets: [1000, 2500] } })).amountText).toBe("10.00");
});

test("errors use server field paths", () => {
  const c = checkout({ fields: { billingAddress: "required" }, charge: { type: "custom", minimum: 500 } });
  const errors = fieldErrors({ ...initialValues(c), amountText: "2" }, c);
  expect(Object.keys(errors).sort()).toEqual(["billing.address1", "billing.city", "billing.state", "billing.zip", "customAmount", "email", "name"]);
  expect(errors.customAmount).toBe("The minimum amount is $5.00");
  expect(fieldErrors({ ...initialValues(c), amountText: "abc" }, c).customAmount).toBe("Enter an amount");
});

test("pay body passes the server schema, copies billing to shipping and omits the amount unless custom", () => {
  const c = checkout({ fields: { billingAddress: "required", shippingAddress: "required" } });
  const addr = { address1: "1 Main St", address2: "", city: "Austin", state: "TX", zip: "78701", country: "US" };
  const values = { ...initialValues(c), name: "Ada Lovelace", email: "ada@example.com", billing: addr, shippingSameAsBilling: true };
  const body = toPayBody(values, c, { attemptId, paymentToken: "tok", card: { brand: "visa", last4: "1111" } }) as any;
  expect(payBodySchema.safeParse(body).success).toBe(true);
  expect(body.shipping).toEqual(addr);
  expect(body.customAmount).toBeUndefined();
  const custom = checkout({ charge: { type: "custom", minimum: 500 } });
  expect((toPayBody({ ...initialValues(custom), amountText: "1,250.5" }, custom, { attemptId }) as any).customAmount).toBe(125050);
});

test("a saved card submission has no token", () => {
  const c = checkout({}, { brand: "visa", last4: "1111", exp: "1029" });
  const body = toPayBody(initialValues(c), c, { attemptId, paymentToken: "tok" }) as any;
  expect(body.useSavedCard).toBe(true);
  expect(body.paymentToken).toBeUndefined();
});
```

Run: `bun test tests/formState.test.ts`
Expected: FAIL.

- [ ] **Step 2: Implement `src/web/checkout/formState.ts`**

```ts
import type { PublicCheckout } from "../../shared/public";
import { AmountError, computeTotals, parseAmountInput } from "../../shared/amount";
import { payBodySchema, validateSubmission } from "../../shared/submission";

export type Address = { address1: string; address2: string; city: string; state: string; zip: string; country: string };
export type FormValues = {
  name: string; email: string; phone: string; company: string;
  billing: Address; shipping: Address; shippingSameAsBilling: boolean;
  custom: Record<string, string | boolean>; consents: string[];
  amountText: string; saveCard: boolean; useSavedCard: boolean;
};

const emptyAddress = (): Address => ({ address1: "", address2: "", city: "", state: "", zip: "", country: "US" });

export function initialValues(c: PublicCheckout): FormValues {
  const preset = c.charge.type === "custom" ? c.charge.presets[0] : undefined;
  return {
    name: "", email: "", phone: "", company: "",
    billing: emptyAddress(), shipping: emptyAddress(),
    shippingSameAsBilling: c.fields.billingAddress !== "off",
    custom: {}, consents: [],
    amountText: preset ? (preset / 100).toFixed(2) : "",
    saveCard: false, useSavedCard: c.savedCard !== null,
  };
}

export function toPayBody(
  v: FormValues, c: PublicCheckout,
  extra: { attemptId: string; paymentToken?: string; card?: { brand: string; last4: string } },
): object {
  const useSaved = v.useSavedCard && c.savedCard !== null;
  const amount = c.charge.type === "custom" ? parseAmountInput(v.amountText) : null;
  return {
    attemptId: extra.attemptId,
    ...(useSaved ? { useSavedCard: true } : { paymentToken: extra.paymentToken, card: extra.card }),
    saveCard: !useSaved && c.offerSave && v.saveCard,
    ...(amount !== null ? { customAmount: amount } : {}),
    name: v.name, email: v.email, phone: v.phone, company: v.company,
    billing: v.billing,
    shipping: v.shippingSameAsBilling && c.fields.billingAddress !== "off" ? v.billing : v.shipping,
    custom: v.custom, consents: v.consents,
  };
}

export function fieldErrors(v: FormValues, c: PublicCheckout): Record<string, string> {
  const body = payBodySchema.parse(toPayBody(v, c, { attemptId: "00000000-0000-4000-8000-000000000000", paymentToken: "x" }));
  const config = { fields: c.fields, content: c.content, customer: { vaultId: null, offerSave: c.offerSave } };
  const out: Record<string, string> = {};
  for (const e of validateSubmission(config, body, c.savedCard !== null)) {
    if (e.field !== "payment") out[e.field] = e.message;
  }
  if (c.charge.type === "custom") {
    const amount = parseAmountInput(v.amountText);
    try { computeTotals(c.charge, amount ?? undefined); }
    catch (e) { if (e instanceof AmountError) out.customAmount = e.message; else throw e; }
  }
  return out;
}
```

Run: `bun test tests/formState.test.ts`
Expected: PASS.

- [ ] **Step 3: Build the field components**

`Field.tsx` is the one input wrapper everything uses: props `label`, `name` (the field path), `error?: string`, `optional?: boolean`, `children`. It renders a `<label>`, an "Optional" tag when `optional`, the control, and the error in an element with `role="alert"` linked by `aria-describedby`, and sets `aria-invalid` on the control. The error slot reserves no height when empty and animates in.

Components, each taking `values`, `onChange(patch)`, `errors`, `touched` and the relevant slice of `checkout`:

| Component | Renders | Notes |
|---|---|---|
| `ContactFields` | Email, phone, company per `fields` mode | `type="email"` with `autocomplete="email"`, `type="tel"` with `autocomplete="tel"`, `autocomplete="organization"`. Skip fields that are `off`. |
| `AddressFields` | Street, apartment (always optional), city, state select from `US_STATES`, ZIP | Takes `kind: "billing" \| "shipping"`. Autocomplete tokens are prefixed with the kind, for example `billing address-line1`, `billing address-level2`, `billing address-level1`, `billing postal-code`. ZIP uses `inputmode="numeric"`. City, state and ZIP share one row on desktop. |
| `CustomFields` | One control per custom field | Text input, select with a blank first option, or checkbox. |
| `AmountInput` | Large amount input with a fixed `$` prefix, plus preset buttons | `inputmode="decimal"`. A preset button sets `amountText` and shows as selected while the text parses to that preset. Shows "Minimum {amount}" as helper text. |
| `Consents` | One checkbox per consent with its label | Required consents show their error under the box. |

When both addresses are on, the shipping section starts with a checked "Same as billing address" checkbox that hides the shipping fields.

`states.ts` exports `US_STATES` with all 50 states plus DC, as `{ code, name }`, sorted by name.

- [ ] **Step 4: Wire validation into `CheckoutPage`**

- Hold `values` and `touched: Set<string>` in state. Compute `errors = fieldErrors(values, checkout)` on every render.
- A field shows its error only when its path is in `touched`. A field becomes touched on blur. A failed submit attempt touches every field and moves focus to the first invalid one.
- `Summary` receives `<AmountInput>` as `customAmountSlot` for custom checkouts, and the totals come from `computeTotals(charge, parseAmountInput(amountText) ?? undefined)` inside a try block that falls back to no total.
- Text blocks from `content.blocks` render as paragraphs (plain text, preserving line breaks, never as HTML). Policy links render in the footer with `target="_blank" rel="noopener noreferrer"`.

- [ ] **Step 5: Verify in the browser**

Create a checkout with every field on:

```bash
curl -s -X POST localhost:3000/api/checkouts -H 'Content-Type: application/json' -d '{
  "name":"Everything","charge":{"type":"custom","minimum":500,"presets":[1000,2500,5000]},
  "fields":{"phone":"optional","company":"optional","billingAddress":"required","shippingAddress":"required",
    "custom":[{"id":"po","label":"PO number","type":"text","required":true},{"id":"size","label":"Size","type":"dropdown","options":["Small","Medium","Large"]},{"id":"gift","label":"This is a gift","type":"checkbox"}]},
  "content":{"headline":"Riverbend Arts","description":"Support the autumn program","blocks":[{"id":"a","text":"Donations are tax deductible."}],
    "consents":[{"id":"terms","label":"I agree to the terms","required":true},{"id":"news","label":"Send me updates","required":false}],
    "links":[{"label":"Terms","url":"https://example.com/terms"}]}}'
```

Check: errors appear on blur and not before, browser autofill fills contact and address, presets select and deselect as the amount is typed, `1,000.50` is accepted and `2` shows the minimum message, "Same as billing" hides and restores shipping, tab order is top to bottom, and every control has a visible focus ring and a label a screen reader announces (check with the accessibility tree in dev tools).

Run: `bun test && bun run typecheck`

- [ ] **Step 6: Commit**

```bash
git add -A && git commit -m "Add checkout form fields and validation"
```

---

### Task 10: Card fields, saved card and the pay flow

**Files:**
- Create: `src/web/checkout/useCardFields.ts`, `src/web/checkout/collectStyle.ts`, `tests/collectStyle.test.ts`, `src/web/checkout/PaymentSection.tsx`, `src/web/checkout/PayButton.tsx`, `src/web/checkout/CardBrand.tsx`
- Modify: `src/web/checkout/CheckoutPage.tsx`, `src/web/styles/checkout.css`

**Interfaces:**
- Consumes: `themeVars`, `submitPayment`, `toPayBody`, `fieldErrors`, `PayResponse`
- Produces:
  - `collectStyle(vars: Record<string, string>): { customCss; focusCss; invalidCss; placeholderCss: Record<string, string>; googleFont: string }`
  - `useCardFields(opts: { tokenizationKey: string; branding: PublicCheckout["branding"]; enabled: boolean }): { status: "loading" | "ready" | "failed"; valid: Record<"ccnumber" | "ccexp" | "cvv", boolean | null>; messages: Record<string, string>; tokenize(): Promise<{ token: string; card: { brand: string; last4: string } }>; retry(): void }`
  - `<PaymentSection>`, `<PayButton state="ready" | "processing" | "success" label />`

Background for the implementer on Collect.js:
- The script is `https://secure.nmi.com/token/Collect.js` with the attribute `data-tokenization-key`. It renders one iframe per field into the elements you name by selector.
- `CollectJS.configure()` draws the iframes. Calling it again redraws them and discards what the customer typed, so call it exactly once per page.
- `CollectJS.startPaymentRequest()` triggers tokenization. The result arrives in the `callback` given to `configure`, as `{ token, card: { number: "411111******1111", type: "visa", ... } }`.
- `validationCallback(field, status, message)` fires per field, `status` true when valid.
- `timeoutCallback` fires when tokenization does not answer within `timeoutDuration` milliseconds, which is what happens when a field is invalid or the connection is poor.
- Only an allow-list of CSS properties is honored inside the iframes. `width`, `margin` shorthand, `border` shorthand and `box-sizing` are ignored. `background-color`, `color`, `font-family`, `font-size`, `font-weight`, `line-height`, `letter-spacing`, `padding`, `height`, `border-radius`, `border-color`, `border-width`, `border-style` and `outline-*` work.
- The docs list styling only as `data-custom-css` style attributes. The camelCase `configure()` keys used below (`customCss`, `googleFont`, `styleSniffer`) follow the same naming as the documented `invalidCss`. Step 4 confirms they take effect and gives the fallback.

- [ ] **Step 1: Write the failing style test**

`tests/collectStyle.test.ts`:

```ts
import { test, expect } from "bun:test";
import { collectStyle } from "../src/web/checkout/collectStyle";
import { themeVars } from "../src/web/checkout/theme";

test("maps theme variables to Collect.js CSS using only allowed properties", () => {
  const s = collectStyle(themeVars({ logo: null, color: "#0B5FFF", font: "DM Sans", corners: "rounded", theme: "dark", layout: "split" }));
  expect(s.googleFont).toBe("DM Sans:400,500");
  expect(s.customCss).toMatchObject({ color: "#F2F4F7", "background-color": "transparent", "font-size": "15px", height: "42px" });
  expect(s.customCss["font-family"]).toContain("DM Sans");
  expect(s.placeholderCss.color).toBe("#9AA4B2");
  expect(s.invalidCss.color).toBe("#FF7A6E");
  const allowed = /^(color|background-color|font-family|font-size|font-weight|line-height|letter-spacing|padding|height|border-width|border-style|outline-style)$/;
  for (const css of [s.customCss, s.focusCss, s.invalidCss, s.placeholderCss]) {
    for (const k of Object.keys(css)) expect(k).toMatch(allowed);
  }
});
```

Run: `bun test tests/collectStyle.test.ts`
Expected: FAIL.

- [ ] **Step 2: Implement `collectStyle.ts` and `useCardFields.ts`**

The iframe input is borderless and transparent. The visible border, radius and focus ring live on our own wrapper element around each iframe, so the card fields look identical to the page's other inputs.

`src/web/checkout/collectStyle.ts`:

```ts
export function collectStyle(vars: Record<string, string>) {
  const family = vars["--font"]!;
  const name = family.match(/^"([^"]+)"/)?.[1] ?? "Inter";
  return {
    googleFont: `${name}:400,500`,
    customCss: {
      color: vars["--text"]!,
      "background-color": "transparent",
      "font-family": family,
      "font-size": "15px",
      "line-height": "20px",
      height: "42px",
      padding: "0 12px",
      "border-width": "0",
      "border-style": "none",
      "outline-style": "none",
    },
    focusCss: { "outline-style": "none" },
    invalidCss: { color: vars["--danger"]! },
    placeholderCss: { color: vars["--muted"]! },
  };
}
```

`src/web/checkout/useCardFields.ts`:

```ts
import { useCallback, useEffect, useRef, useState } from "react";
import type { PublicCheckout } from "../../shared/public";
import { themeVars } from "./theme";
import { collectStyle } from "./collectStyle";

declare global { interface Window { CollectJS?: any } }

const SRC = "https://secure.nmi.com/token/Collect.js";
type FieldName = "ccnumber" | "ccexp" | "cvv";
type Tokenized = { token: string; card: { brand: string; last4: string } };

function loadScript(key: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SRC;
    s.setAttribute("data-tokenization-key", key);
    s.setAttribute("data-variant", "inline");
    s.onload = () => resolve();
    s.onerror = () => { s.remove(); reject(new Error("Collect.js failed to load")); };
    document.head.appendChild(s);
  });
}

export function useCardFields(opts: { tokenizationKey: string; branding: PublicCheckout["branding"]; enabled: boolean }) {
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [valid, setValid] = useState<Record<FieldName, boolean | null>>({ ccnumber: null, ccexp: null, cvv: null });
  const [messages, setMessages] = useState<Record<string, string>>({});
  const [attempt, setAttempt] = useState(0);
  const configured = useRef(false);
  const pending = useRef<{ resolve: (t: Tokenized) => void; reject: (e: Error) => void } | null>(null);

  useEffect(() => {
    if (!opts.enabled || configured.current) return;
    let cancelled = false;
    setStatus("loading");
    const giveUp = setTimeout(() => { if (!cancelled && !configured.current) setStatus("failed"); }, 15_000);

    (window.CollectJS ? Promise.resolve() : loadScript(opts.tokenizationKey))
      .then(() => {
        if (cancelled || configured.current) return;
        configured.current = true;
        const style = collectStyle(themeVars(opts.branding));
        window.CollectJS.configure({
          variant: "inline",
          styleSniffer: false,
          ...style,
          fields: {
            ccnumber: { selector: "#card-number", title: "Card number", placeholder: "1234 1234 1234 1234" },
            ccexp: { selector: "#card-exp", title: "Expiration date", placeholder: "MM / YY" },
            cvv: { display: "required", selector: "#card-cvv", title: "Security code", placeholder: "CVC" },
          },
          timeoutDuration: 15_000,
          fieldsAvailableCallback: () => { clearTimeout(giveUp); if (!cancelled) setStatus("ready"); },
          validationCallback: (field: FieldName, ok: boolean, message: string) => {
            setValid((v) => ({ ...v, [field]: ok }));
            setMessages((m) => ({ ...m, [field]: ok ? "" : message }));
          },
          timeoutCallback: () => {
            pending.current?.reject(new Error("Check your card details and try again."));
            pending.current = null;
          },
          callback: (response: any) => {
            const number: string = response?.card?.number ?? "";
            if (response?.token) {
              pending.current?.resolve({ token: response.token, card: { brand: response.card?.type ?? "", last4: number.slice(-4) } });
            } else {
              pending.current?.reject(new Error("Check your card details and try again."));
            }
            pending.current = null;
          },
        });
      })
      .catch(() => { clearTimeout(giveUp); if (!cancelled) setStatus("failed"); });

    return () => { cancelled = true; clearTimeout(giveUp); };
  }, [opts.enabled, opts.tokenizationKey, attempt]);

  const tokenize = useCallback((): Promise<Tokenized> => {
    if (!window.CollectJS || !configured.current) return Promise.reject(new Error("Card fields are not ready. Reload the page and try again."));
    return new Promise((resolve, reject) => {
      pending.current = { resolve, reject };
      window.CollectJS.startPaymentRequest();
    });
  }, []);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return { status, valid, messages, tokenize, retry };
}
```

Run: `bun test tests/collectStyle.test.ts && bun run typecheck`
Expected: PASS.

- [ ] **Step 3: Build the payment section and pay flow**

`PaymentSection` renders, in order:
1. "Name on card" input (`autocomplete="cc-name"`), always shown.
2. When `checkout.savedCard` exists: two radio options. First "{Brand} ending in {last4}" with the brand mark and "Expires MM/YY", selected by default. Second "Use a different card". The card fields below render only when the second is selected.
3. Card fields: a full-width wrapper `div.card-field` containing `<div id="card-number">`, then a row with `#card-exp` and `#card-cvv`. Each wrapper has a visible label above it. While `status === "loading"` the wrappers show a skeleton shimmer. The wrapper gets `data-invalid` when `valid[field] === false` and shows `messages[field]` beneath it.
4. When `checkout.offerSave` and a new card is being entered: a "Save this card for next time" checkbox.
5. When `status === "failed"`: an alert in place of the fields reading "Secure card fields couldn't load. Check your connection or disable content blockers for this page." with a "Try again" button that calls `retry()`.

The card field containers must stay mounted once Collect.js has drawn into them. When the saved card is selected, hide them with the `hidden` attribute and do not unmount them. `useCardFields` is called with `enabled: !preview`. In preview mode (used by the builder in phase 2) the wrappers render static placeholders and Collect.js is never loaded.

`CardBrand` renders a small inline SVG mark for `visa`, `mastercard`, `amex`, `discover`, and a generic card outline otherwise.

`PayButton` label by charge type: "Pay {total}", "Subscribe for {amount} per {interval}", or "Pay" when a custom amount is not yet valid. States:
- `ready`: brand background, `--on-brand` text, lock icon.
- `processing`: disabled, spinner, label "Processing".
- `success`: check mark drawn in over 300ms, then navigate.

Pay flow in `CheckoutPage`, in a single `onSubmit`:

```ts
async function onSubmit(e: React.FormEvent) {
  e.preventDefault();
  if (phase !== "ready") return;                 // guards double clicks
  setBanner(null);
  const errors = fieldErrors(values, checkout);
  if (Object.keys(errors).length) { touchAll(); focusFirstInvalid(); return; }

  setPhase("processing");
  try {
    const useSaved = values.useSavedCard && checkout.savedCard !== null;
    const tokenized = useSaved ? null : await card.tokenize();
    const result = await submitPayment(checkout.id, toPayBody(values, checkout, {
      attemptId: attemptId.current, paymentToken: tokenized?.token, card: tokenized?.card,
    }));

    if (result.status === "paid") {
      setPhase("success");
      setTimeout(() => { location.assign(result.receiptUrl); }, 700);
      return;
    }
    if (result.status === "invalid") {
      setServerErrors(Object.fromEntries(result.errors.map((x) => [x.field, x.message])));
      touchAll(); focusFirstInvalid();
    } else {
      setBanner(result.message);
    }
    // A used token cannot be reused and a finished attempt cannot be retried, so start a new attempt.
    // The unknown outcome keeps its attempt id so a retry cannot double charge.
    if (result.status !== "unknown" && result.status !== "in_progress") attemptId.current = crypto.randomUUID();
    setPhase(result.status === "unknown" ? "blocked" : "ready");
  } catch (err) {
    setBanner(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    setPhase("ready");
  }
}
```

Supporting state: `phase: "ready" | "processing" | "success" | "blocked"`, `attemptId = useRef(crypto.randomUUID())`, `banner: string | null`, `serverErrors` merged over `fieldErrors` for display and cleared for a field when that field changes. While `phase !== "ready"` every input is disabled through a `<fieldset disabled>` around the form. In `blocked` the pay button stays disabled and the banner stays visible. The banner renders above the pay button with `role="alert"` and receives focus when it appears.

- [ ] **Step 4: Verify in the browser on the test gateway**

Run `bun run dev` and open a fixed-amount checkout.

1. Confirm the card fields match the other inputs: same height, font, text color, placeholder color, border and radius, in light and dark themes and with two different fonts. Confirm the focus ring appears on the wrapper when a card field is focused. If `:focus-within` on the wrapper does not fire for the iframe, move the focus treatment into `focusCss` using `border-color`, `border-width` and `border-style` on the iframe input and drop the wrapper border for card fields.
2. If the custom styling has no effect at all, the camelCase `configure()` keys are not honored. Fall back to setting `data-custom-css`, `data-focus-css`, `data-invalid-css`, `data-placeholder-css`, `data-google-font` and `data-style-sniffer="false"` as attributes on the script tag in `loadScript` (JSON-encode the CSS objects), and remove those keys from `configure()`.
3. Pay with `4111111111111111`, expiry `10/29`, CVC `999`. Expect the success animation and a redirect to `/c/<id>/success?payment=pay_...`.
4. On a custom-amount checkout pay `0.50` by setting the minimum to 50 cents. Expect the decline banner and that everything typed is still there, then change the amount to `5.00` and pay again without reloading. Expect success.
5. Submit with an empty card number. Expect "Check your card details and try again." and the button back to ready.
6. Block `secure.nmi.com` in dev tools (Network, request blocking) and reload. Expect the "couldn't load" alert within 15 seconds and a working "Try again" after unblocking.
7. Double click the pay button quickly. Expect one transaction in the server log.
8. Create a checkout with `"customer":{"offerSave":true}`, tick "Save this card" and pay. Note the vault id from the gateway (rerun the lookup in `scripts/probe-gateway.ts` or check the merchant portal), create a second checkout with that `vaultId`, and confirm the saved card shows preselected, pays without card entry, and "Use a different card" reveals working fields.
9. Pay a monthly subscription checkout. Expect two gateway calls in the server log and a subscription id stored.

Run: `bun test && bun run typecheck`

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "Add card fields, saved cards and the pay flow"
```

---

### Task 11: Receipt page

**Files:**
- Create: `src/web/checkout/ReceiptPage.tsx`
- Modify: `src/web/App.tsx`, `src/web/styles/checkout.css`

**Interfaces:**
- Consumes: `fetchReceipt`, `Receipt`, `themeVars`, `googleFontUrl`, `formatMoney`, `CardBrand`, `Unavailable`
- Produces: `<ReceiptPage checkoutId paymentId />`

- [ ] **Step 1: Build the page**

`App.tsx` renders `<ReceiptPage>` for `/c/:id/success`, reading `payment` from the query string. A missing parameter or a null receipt renders `<Unavailable />`.

Content, in a single centered card themed with the checkout's branding:
1. The merchant logo when there is one.
2. A large check mark in the brand color that draws in on load.
3. Heading "Payment received" and the amount in large type.
4. The merchant's `thankYou` message.
5. A details list: each summary line with its amount, then "Paid with" showing the brand mark and "ending in {last4}", "Date" formatted like "October 3, 2026", and "Transaction ID".
6. For subscriptions: "Next payment" with the formatted `nextBillingDate` and "{amount} every {interval}". When `setupFailed` is true, show in its place "Your payment went through, but we couldn't set up the recurring schedule. The merchant will be in touch."
7. The test ribbon when `mode === "test"`.
8. A "Print receipt" text button that calls `window.print()`, and a print stylesheet that hides the button and ribbon and removes backgrounds.

Dates in `nextBillingDate` are `YYYY-MM-DD`. Format them with `timeZone: "UTC"` so they do not shift a day.

- [ ] **Step 2: Verify in the browser**

Pay a fixed, an items and a subscription checkout and check each receipt at 1440px and 390px, in light and dark, plus print preview. Open `/c/<id>/success` with no `payment` and with `payment=pay_missing` and expect the unavailable page.

Run: `bun test && bun run typecheck`

- [ ] **Step 3: Commit**

```bash
git add -A && git commit -m "Add receipt page"
```

---

### Task 12: Sample checkouts, polish pass and README

**Files:**
- Create: `scripts/seed.ts`
- Modify: `README.md`, `src/web/styles/*.css`, components as the polish pass requires

**Interfaces:**
- Consumes: the running API

- [ ] **Step 1: Write the seed script**

`scripts/seed.ts` posts four checkouts to the running server and prints their links. These are the four templates phase 2 will reuse, so keep the content realistic.

```ts
const base = process.env.BASE_URL ?? "http://localhost:3000";

const samples = [
  {
    name: "Invoice payment", charge: { type: "fixed", amount: 48500, description: "Invoice 2026-1042" },
    fields: { company: "optional", billingAddress: "required", custom: [{ id: "po", label: "PO number", type: "text" }] },
    content: { headline: "Halvorsen Design Studio", description: "Brand identity, final installment",
      links: [{ label: "Terms", url: "https://example.com/terms" }] },
    branding: { color: "#1B2A4A", font: "Inter", layout: "centered" },
  },
  {
    name: "Product order",
    charge: { type: "items", items: [
      { name: "Stoneware mug", unitAmount: 2800, quantity: 2 },
      { name: "Linen tea towel", unitAmount: 1800, quantity: 1 },
    ], tax: 611, shipping: 700 },
    fields: { phone: "optional", billingAddress: "required", shippingAddress: "required" },
    content: { headline: "Fernwood Goods", description: "Order 5521",
      consents: [{ id: "terms", label: "I agree to the terms of sale", required: true }] },
    branding: { color: "#1F4D3A", font: "Source Serif 4", layout: "split" },
    customer: { offerSave: true },
  },
  {
    name: "Donation", charge: { type: "custom", minimum: 500, presets: [2500, 5000, 10000], description: "Autumn program fund" },
    fields: { billingAddress: "optional", custom: [{ id: "dedication", label: "Dedication", type: "text" }] },
    content: { headline: "Riverbend Arts Collective", description: "Your gift funds free workshops for local students.",
      blocks: [{ id: "tax", text: "Riverbend Arts Collective is a registered nonprofit. Donations are tax deductible." }],
      consents: [{ id: "news", label: "Send me occasional updates", required: false }],
      thankYou: "Thank you for your generosity. A receipt is on its way to your inbox." },
    branding: { color: "#B4432E", font: "DM Sans", layout: "centered", corners: "pill" },
  },
  {
    name: "Membership", charge: { type: "subscription", amount: 2900, interval: "month", description: "Studio membership" },
    fields: { phone: "required" },
    content: { headline: "Northside Climbing", description: "Unlimited access, cancel any time.",
      consents: [{ id: "waiver", label: "I have read and accept the liability waiver", required: true }] },
    branding: { color: "#F2B705", font: "Manrope", theme: "dark", layout: "split" },
  },
];

for (const sample of samples) {
  const res = await fetch(`${base}/api/checkouts`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sample),
  });
  const data = await res.json() as any;
  if (!res.ok) { console.error(sample.name, data); process.exit(1); }
  console.log(`${sample.name.padEnd(18)} ${data.url}`);
}
```

Run: `bun run dev` in one shell, `bun run seed` in another.
Expected: four links printed, each opening a working checkout.

- [ ] **Step 2: Polish pass**

Open the four seeded checkouts side by side and fix what falls short of the design direction above. Work through this list on each, at 1440px, 768px and 390px:

- Spacing rhythm is consistent and nothing touches a container edge.
- The amount is the strongest element on the page, with tabular numerals.
- Card fields are indistinguishable from native inputs in idle, focus, invalid and disabled states.
- The yellow brand color (`#F2B705`) has dark text on it in the pay button and summary panel.
- Loading shows a layout-shaped skeleton, never a blank page or a lone spinner.
- Totals and the pay button label animate when a custom amount changes, and nothing animates under `prefers-reduced-motion: reduce`.
- The whole form is usable with the keyboard alone, focus is always visible, and error messages are announced.
- Text contrast meets 4.5:1 in both themes (check with dev tools).
- No user-facing string contains an em dash: `grep -rn "—" src/` returns nothing.

- [ ] **Step 3: Write the README**

Replace `README.md` with: what the project is (two sentences), setup (`bun install`, the six `.env` variables by name with a one-line description each and no values), how to run (`bun run dev`, `bun run seed`), how to create a checkout with curl (one fixed-amount example and a pointer to `scripts/seed.ts` for the others), test card details (`4111111111111111`, any future expiry, CVC `999`, amounts under $1.00 decline), a "What works in this phase" list, and a "Not yet built" list (builder, Developers panel, surcharging).

- [ ] **Step 4: Full run-through on the test gateway**

With a fresh database (`rm -rf data`, restart, `bun run seed`), pay each of the four checkouts once and confirm the receipt. Then confirm one decline, one saved-card payment and one phone-width payment. Record anything that failed.

Run: `bun test && bun run typecheck`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "Add sample checkouts, polish pass and README"
```

---

## Spec coverage for this phase

| Spec item | Task |
|---|---|
| One process with `bun run dev` | 1 |
| Configuration schema and rules | 2 |
| Amount recomputed on the server | 3, 7 |
| SQLite storage | 4 |
| Keys per mode, secrets stay on the server | 5, 6 |
| `POST`, `GET`, `PATCH /api/checkouts`, public view | 6 |
| `POST /api/checkouts/:id/pay` for all four charge types | 7 |
| Save card and saved card via Customer Vault ID | 7, 10 |
| Subscriptions through recurring billing | 5 (probe), 7 |
| Three layouts, phone layout, test ribbon | 8 |
| Fields, custom fields, text blocks, consents, links | 9 |
| Collect.js card fields styled to match | 10 |
| Pay button states, declines keep input | 10 |
| Receipt | 7, 11 |
| "This checkout isn't available" page | 8 |
| Missing keys reported | 6, 8 |
| Unit and API tests, manual run-through | 2 to 7, 12 |

Left for later phases as the spec orders them: checkout list, builder, templates in the interface, "Get link" and QR code (phase 2), Developers panel (phase 3), surcharging and `GET /api/account/surcharge` and `POST /api/checkouts/:id/surcharge-quote` (phase 4).
