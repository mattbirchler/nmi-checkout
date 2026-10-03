# Phase 2: Builder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A merchant-facing web interface where a non-developer picks a template, edits a checkout with a live preview, and gets a link (with a QR code) that opens the real checkout page.

**Architecture:** The builder is part of the same React app and Bun server as phase 1. It edits one `CheckoutConfig` held in client state, saves it with a debounced `PATCH /api/checkouts/:id`, and renders the existing `CheckoutPage` component in preview mode from that same state, so the preview is the real page. No new storage. Server additions are small: templates, first-run seeding, delete, and an account endpoint that reports which key sets exist.

**Tech Stack:** As phase 1 (Bun 1.4, TypeScript, React 19, zod 3, plain CSS with custom properties, `bun test`). One new dependency: `qrcode` (QR code as SVG).

**Spec:** `docs/superpowers/specs/2026-10-03-nmi-checkout-design.md` (sections "Screens", "Builder", "Error handling").

## Global Constraints

- Everything in phase 1's constraints still holds: integer cents everywhere, the server recomputes amounts, secrets never reach the browser, the Customer Vault ID never reaches the checkout page, gateway host `https://secure.nmi.com`, commit after every task on `checkout-concept`, never merge, never print `.env` values.
- Never submit a sale on a live-mode checkout. All payment verification uses test-mode checkouts and the test card `4111111111111111`, expiry `10/29`, CVC `999`.
- No em dashes in any user-facing text.
- The preview must be the real `CheckoutPage` component with `preview` set, never a separate imitation. Collect.js is never loaded in the builder.
- Checkout styles stay scoped under `:where(.checkout)`. Merchant interface styles live in `src/web/styles/merchant.css` and are scoped under a `.merchant` root with a `:where(.merchant)` prefix, so neither side can restyle the other.
- The builder never has a save button. Changes save automatically and the top bar shows the save state.
- Surcharging stays disabled in this phase. The toggle is rendered but cannot be switched on.
- Merchant interface look: calm, neutral, tool-like. System or Inter type, 13 to 14px controls, a light gray canvas, white panels, one accent (`#0B5FFF`). It must not compete with the preview, which is the star of the screen.

## Review Focus

1. Typing quickly in the editor must never lose characters or reorder them, and a slow or failed save must never overwrite newer local edits with an older server response. (Task 3: autosave tests.)
2. An edit the server rejects (422) must show which field is wrong and keep the merchant's input, not silently revert or get stuck "Saving". (Task 3 tests, Task 4 and 5 browser checks.)
3. Switching charge type must not destroy what the merchant typed for another type during the same session, and must always produce a valid configuration. (Task 4: charge draft tests.)
4. A logo that is too large or not an image must be refused with a clear message, not saved as a broken checkout. (Task 5 test.)
5. Switching to live when live keys are missing, or enabling something that conflicts (surcharge on test, on subscriptions), must be explained in the interface, never a raw error. (Task 3 and 5.)

## File Structure

| File | Responsibility |
|---|---|
| `src/shared/templates.ts` | The four template configurations (already created in phase 1 Task 12 as the seed data) |
| `src/shared/config.ts` | Add URL scheme rules for links and logo |
| `src/server/app.ts` | Add `DELETE /api/checkouts/:id`, `GET /api/account`, `GET /api/templates` |
| `src/server/seed.ts` | First-run seeding of the four templates |
| `src/web/merchant/api.ts` | Typed calls for the merchant routes |
| `src/web/merchant/HomePage.tsx` | Checkout list and "New checkout" |
| `src/web/merchant/TemplatePicker.tsx` | Template choice dialog |
| `src/web/merchant/BuilderPage.tsx` | Builder frame: top bar, editor pane, preview pane |
| `src/web/merchant/useCheckoutEditor.ts` | Editor state, autosave, save status, server errors |
| `src/web/merchant/chargeDraft.ts` | Per-type charge drafts so switching type keeps input |
| `src/web/merchant/editor/*.tsx` | One file per editor section, plus shared controls |
| `src/web/merchant/Preview.tsx` | Renders `CheckoutPage` in preview mode at desktop or phone width |
| `src/web/merchant/GetLink.tsx` | Link panel with copy, open and QR code |
| `src/web/styles/merchant.css` | Merchant interface styles |
| `tests/*.test.ts` | Tests for the new server routes and client logic |

---

### Task 1: Server additions for the builder

**Files:**
- Modify: `src/shared/config.ts`, `src/server/app.ts`, `src/server/index.ts`, `src/server/db.ts`, `tests/config.test.ts`, `tests/api.test.ts`
- Create: `src/server/seed.ts`, `tests/seed.test.ts`

**Interfaces:**
- Consumes: `TEMPLATES` from `src/shared/templates.ts` (an array of `{ key: string; label: string; description: string; config: unknown }`; if phase 1 exported a different shape, adapt this task to it and keep the four keys `invoice`, `order`, `donation`, `membership`).
- Produces:
  - `db.deleteCheckout(id: string): boolean`
  - `seedIfEmpty(db: Db): number` (inserts each template once when the checkouts table is empty; returns how many were inserted)
  - `DELETE /api/checkouts/:id` → 204, or 404
  - `GET /api/account` → `{ modes: { test: boolean; live: boolean } }` (true when all three keys for that mode are set; no key values)
  - `GET /api/templates` → `{ templates: [{ key, label, description, config }] }` with each `config` fully parsed (defaults filled)

- [ ] **Step 1: Tighten URL rules in the schema (TDD)**

Add tests to `tests/config.test.ts`, see them fail, then implement:
- `content.links[].url` accepts only `http:` and `https:` URLs. `javascript:alert(1)`, `data:text/html,x` and `ftp://x` are rejected with the message "Links must start with http:// or https://".
- `branding.logo` accepts `null`, an `https:` URL, an `http:` URL, or a data URL whose media type is `image/png`, `image/jpeg`, `image/webp`, `image/gif` or `image/svg+xml`. Anything else (including `javascript:` and `data:text/html`) is rejected with "The logo must be an image".
- `content.consents[].id` and `content.blocks[].id` must each be unique, with the same style of message as custom field ids.

- [ ] **Step 2: Delete, account and templates routes (TDD)**

Add tests to `tests/api.test.ts` using `startTestServer()`:
- Delete returns 204 and the checkout is gone from get and list; deleting again returns 404.
- `GET /api/account` returns `{ modes: { test: true, live: false } }` with the default test `keysFor`, and the response text contains none of the stub key strings.
- `GET /api/templates` returns four templates whose `config` passes `parseConfig` unchanged and whose `mode` is `test`.

- [ ] **Step 3: First-run seeding (TDD)**

`tests/seed.test.ts`: on an empty in-memory db `seedIfEmpty` inserts four checkouts and returns 4; a second call returns 0 and leaves four; a db with one checkout is not seeded. Call `seedIfEmpty(db)` once at startup in `src/server/index.ts` and log how many were added. Change `scripts/seed.ts` (from phase 1) to be a thin wrapper that posts the same templates, or delete it if it is now redundant and update the README line that mentions it.

- [ ] **Step 4: Verify and commit**

Run: `bun test && bun run typecheck`. Start the dev server with a fresh `data/` and confirm `GET /api/checkouts` lists four checkouts.

```bash
git add -A && git commit -m "Add templates, seeding, delete and account routes"
```

---

### Task 2: Merchant shell, checkout list and template picker

**Files:**
- Create: `src/web/merchant/api.ts`, `src/web/merchant/HomePage.tsx`, `src/web/merchant/TemplatePicker.tsx`, `src/web/merchant/MerchantShell.tsx`, `src/web/styles/merchant.css`, `src/web/merchant/describe.ts`, `tests/describe.test.ts`
- Modify: `src/web/App.tsx`, `src/web/index.html`

**Interfaces:**
- Produces:
  - `describeCharge(charge: Charge): string` in `describe.ts`: "$485.00 one time", "3 items, $82.11", "Customer chooses, from $5.00", "$29.00 per month" (TDD, one test per charge type plus singular "1 item" and a subscription with a payment count: "$29.00 per month, 12 payments")
  - `merchantApi`: `listCheckouts()`, `getCheckout(id)`, `createCheckout(config)`, `patchCheckout(id, config)` (returns `{ ok: true, config } | { ok: false, errors }`), `deleteCheckout(id)`, `getAccount()`, `getTemplates()`
  - `<MerchantShell title actions>` wrapping merchant pages (top bar with the product name "NMI Checkout")
  - Client-side navigation helper `navigate(path)` using `history.pushState` and a `popstate` listener in `App.tsx`, so moving between the list and the builder does not reload the page. Links to `/c/...` remain normal links that open in a new tab.

- [ ] **Step 1: `describeCharge` (TDD)**, then the API module.

- [ ] **Step 2: Home page at `/`**

A page titled "Checkouts" with a primary "New checkout" button. Each checkout is a card showing: a small visual identity block (brand color swatch with the logo or the first letter of the headline, using the checkout's own font and corner style), the checkout name, `describeCharge`, a "Test" or "Live" badge, and "Edited 5 minutes ago" style relative time. The whole card opens the builder. A quiet overflow menu on each card offers "Open checkout" (new tab), "Copy link" and "Delete" (delete asks for confirmation in a small inline popover, not `window.confirm`). Cards sit in a responsive grid. The empty state (no checkouts) explains what a checkout is in one sentence and shows the "New checkout" button.

- [ ] **Step 3: Template picker**

"New checkout" opens a dialog (`<dialog>` element, focus trapped, Escape closes) with the four templates as large choices, each with its label, one-line description and a miniature look (brand color, layout hint). Choosing one creates the checkout from the template's config with the name set to the template label, then navigates to `/builder/:id`.

- [ ] **Step 4: Verify in the browser and commit**

At 1440px and 900px: the list with the four seeded checkouts, the card menu, delete with confirmation, the empty state (delete all four), the template dialog, keyboard-only use of the dialog, and creating a checkout landing on `/builder/:id` (which may still be a placeholder page). No console errors. Run `bun test && bun run typecheck`.

```bash
git add -A && git commit -m "Add merchant shell, checkout list and template picker"
```

---

### Task 3: Builder frame, editor state, autosave and live preview

**Files:**
- Create: `src/web/merchant/BuilderPage.tsx`, `src/web/merchant/useCheckoutEditor.ts`, `src/web/merchant/saveQueue.ts`, `tests/saveQueue.test.ts`, `src/web/merchant/Preview.tsx`
- Modify: `src/web/App.tsx`, `src/web/styles/merchant.css`

**Interfaces:**
- Consumes: `merchantApi`, `CheckoutPage`, `toPublicCheckout`, `parseConfig`
- Produces:
  - `createSaveQueue(save: (config: CheckoutConfig) => Promise<SaveResult>, opts: { delayMs: number; onStatus: (s: SaveStatus) => void })` returning `{ push(config): void; flush(): Promise<void>; dispose(): void }`, where `SaveResult = { ok: true } | { ok: false; errors: FieldError[] } | { ok: false; network: true }` and `SaveStatus = { state: "saved" | "saving" | "unsaved" | "invalid" | "offline"; errors: FieldError[] }`
  - `useCheckoutEditor(id)` returning `{ loading, notFound, config, update(mutator: (draft: CheckoutConfig) => void), status, errorFor(path: string): string | undefined, account }`
  - `<Preview config id device="desktop" | "phone" />`

- [ ] **Step 1: Save queue (TDD, with fake timers or injected `setTimeout`)**

Behavior to test:
- Several pushes inside `delayMs` produce one save with the latest config.
- A push while a save is in flight does not start a second save; when the first finishes, one more save runs with the latest config. Saves never overlap.
- Status goes `unsaved` → `saving` → `saved`. A push during a save leaves the status `saving`, not `saved`, until the follow-up save finishes.
- A 422 result sets `invalid` with the errors and keeps the queue usable: the next push saves again.
- A network failure sets `offline` and retries on the next push; `flush()` forces any pending save immediately.
- `dispose()` cancels the timer and makes later pushes no-ops.

- [ ] **Step 2: Editor hook**

`useCheckoutEditor` loads the checkout and `GET /api/account`, holds `config` in state, and applies `update` with a structured clone so callers can mutate a draft. Every update pushes to the save queue (`delayMs` 400). Local state is the source of truth: a save response never replaces local state. `errorFor(path)` returns the server's message for that field path while the status is `invalid`. Flush on page hide (`visibilitychange`) and before navigating away.

Local validation before saving: run `parseConfig` on the draft. If it fails, set status `invalid` with those errors and do not call the server (the last valid config stays saved and stays in the preview). This keeps half-typed values, such as an empty amount, from producing a broken preview.

- [ ] **Step 3: Builder frame**

Route `/builder/:id`. Full-height layout: a top bar, an editor pane about 400px wide on the left that scrolls on its own, and the preview pane filling the rest on a subtly textured gray canvas.

Top bar, left to right: back arrow to the list, the checkout name as an inline-editable text field, the save state ("Saved", "Saving", "Unsaved changes", "Fix the highlighted fields", "Offline, will retry"), a Test or Live segmented switch, a desktop or phone toggle for the preview, and a primary "Get link" button (wired in Task 6; for now it opens the checkout in a new tab).

The Test or Live switch: choosing Live when `account.modes.live` is false does not switch; it shows a popover "Live keys are not configured. Add LIVE_API, LIVE_V4 and LIVE_PUBLIC to .env and restart." Choosing Live when keys exist switches the mode and shows a small persistent "Live: real cards will be charged" note beside the switch.

The editor pane in this task holds five collapsed section headers with one-line summaries ("What you're charging", "What you collect", "Content", "Branding", "Payment options"); their contents come in Tasks 4 and 5. A "Developers" tab label sits beside an "Editor" tab label at the top of the pane; in this phase the Developers tab shows "Coming next" and is filled in phase 3.

- [ ] **Step 4: Preview**

`Preview` builds a `PublicCheckout` with `toPublicCheckout(id, lastValidConfig, "preview", null)` and renders `<CheckoutPage checkout={...} preview />` inside a framed surface that looks like a browser window (desktop) or a phone outline (phone, 390px wide). The frame scrolls internally. Because the checkout uses container queries, the phone frame must trigger the phone layout with no extra code; verify that it does. The preview is interactive enough to type into fields, but the pay button is inert and no network calls are made from it.

Changing the brand color, layout or theme must update the preview within one frame, without remounting the whole page (no flash, and anything typed into the preview's fields survives a branding change).

- [ ] **Step 5: Verify in the browser and commit**

With a seeded checkout: rename it and reload (name persisted); watch the save state change; toggle desktop and phone preview; confirm the phone frame shows the phone layout; try Live with no live keys (if live keys are present in `.env`, confirm the switch works and the note shows, then switch back to Test and do nothing else on live); kill the dev server mid-edit and confirm "Offline, will retry", then restart and confirm it recovers. Run `bun test && bun run typecheck`.

```bash
git add -A && git commit -m "Add builder frame with autosave and live preview"
```

---

### Task 4: Editor sections for charge and fields

**Files:**
- Create: `src/web/merchant/chargeDraft.ts`, `tests/chargeDraft.test.ts`, `src/web/merchant/editor/controls.tsx`, `src/web/merchant/editor/Section.tsx`, `src/web/merchant/editor/ChargeSection.tsx`, `src/web/merchant/editor/FieldsSection.tsx`, `src/web/merchant/editor/MoneyInput.tsx`, `tests/moneyInput.test.ts`
- Modify: `src/web/merchant/BuilderPage.tsx`, `src/web/styles/merchant.css`

**Interfaces:**
- Consumes: `useCheckoutEditor`, `parseAmountInput`, `formatMoney`, `Charge`
- Produces:
  - `chargeDrafts(initial: Charge)` returning an object with `current(): Charge`, `switchTo(type: Charge["type"]): Charge` and `remember(charge: Charge): void`. Switching to a type seen before in this session restores it exactly; switching to an unseen type creates a sensible default carrying over what transfers (a fixed amount becomes the subscription amount and the single item's price; a description carries between fixed, custom and subscription).
  - `centsToInput(cents: number): string` and `inputToCents(text: string): number | null` in `MoneyInput.tsx` (thin wrappers over the shared parser; TDD: `2500` ↔ `"25.00"`, `"1,000.5"` → `100050`, `""` → `null`)
  - Shared controls in `controls.tsx`: `TextField`, `TextArea`, `Segmented`, `Toggle`, `SelectField`, `IconButton`, each taking `label`, `value`, `onChange`, and `error?: string`
  - `<Section title summary open onToggle>`: only one section is open at a time; the first is open by default

- [ ] **Step 1: `chargeDraft` and money helpers (TDD)**

Tests: defaults for each unseen type are valid under `parseConfig`; switching fixed → items → fixed restores the original; a fixed amount of 2500 carries to subscription amount 2500 and to one item priced 2500 with quantity 1; `remember` then `switchTo` round-trips an edited items list.

- [ ] **Step 2: "What you're charging"**

A four-way choice of charge type shown as cards with an icon and one-line explanation: "One-time amount", "Line items", "Customer chooses", "Subscription". Below it, the inputs for the chosen type:
- One-time amount: amount, description.
- Line items: a list of rows (name, unit price, quantity, remove button) with "Add item", then tax and shipping amounts. Show the computed total beneath.
- Customer chooses: minimum amount, up to six preset amounts as removable chips with an "Add preset" input, description.
- Subscription: amount, an interval choice (weekly, monthly, yearly), "Ends after" with "Never" or a number of payments, description.

`MoneyInput` shows a `$` prefix, accepts typing freely, commits a parsed value on change when valid, and reformats on blur. While the text is not a valid amount it shows the field as invalid and the previous valid amount stays in the config.

The section summary line uses `describeCharge`.

- [ ] **Step 3: "What you collect"**

Five rows (Email, Phone, Company, Billing address, Shipping address), each with a three-way `Segmented` control: Off, Optional, Required. Then "Custom fields": a list where each field has a label, a type (Text, Dropdown, Checkbox), a Required toggle and a remove button; dropdown fields get an options editor (chips with add and remove). "Add field" appends one with a generated unique id derived from the label (`po_number`), kept stable once created. The limit of 10 fields disables "Add field" with an explanation. Server or local validation messages appear on the exact control via `errorFor("fields.custom.2.options")` and similar paths.

Summary line examples: "Email, billing address, 2 custom fields".

- [ ] **Step 4: Verify in the browser and commit**

Edit each charge type and watch the preview follow on every keystroke that yields a valid config; switch types back and forth and confirm nothing typed is lost; produce an invalid state (clear the amount) and confirm the field is marked, the save state says "Fix the highlighted fields" and the preview keeps the last valid amount; add, edit and remove custom fields including a dropdown with no options (error shown on the options editor). Keyboard-only use of the list editors. Run `bun test && bun run typecheck`.

```bash
git add -A && git commit -m "Add charge and fields editor sections"
```

---

### Task 5: Editor sections for content, branding and payment options

**Files:**
- Create: `src/web/merchant/editor/ContentSection.tsx`, `src/web/merchant/editor/BrandingSection.tsx`, `src/web/merchant/editor/PaymentSection.tsx`, `src/web/merchant/logo.ts`, `tests/logo.test.ts`
- Modify: `src/web/merchant/BuilderPage.tsx`, `src/web/styles/merchant.css`

**Interfaces:**
- Consumes: `useCheckoutEditor`, the shared controls, `FONTS`
- Produces:
  - `readLogoFile(file: { type: string; size: number; arrayBuffer(): Promise<ArrayBuffer> }): Promise<{ ok: true; dataUrl: string } | { ok: false; message: string }>` in `logo.ts`

- [ ] **Step 1: Logo reading (TDD)**

`readLogoFile` accepts PNG, JPEG, WebP, GIF and SVG up to 400 KB and returns a data URL. Larger files return "That image is too large. Use one under 400 KB." Other types return "Use a PNG, JPG, WebP, GIF or SVG image." Test all three paths with small in-memory buffers.

- [ ] **Step 2: "Content"**

Headline, description (multi-line), text blocks (a list of multi-line texts with add and remove, limit 6), consent checkboxes (label, Required toggle, add and remove, limit 4, ids generated like custom fields), policy links (label and URL pairs, limit 4), and the thank-you message. Summary line: the headline, or "No headline".

- [ ] **Step 3: "Branding"**

- Logo: a drop zone and file button using `readLogoFile`, a thumbnail with "Remove" once set, and the refusal message inline.
- Brand color: eight curated swatches plus a native color input and a hex text field that stay in sync; invalid hex is marked and not saved.
- Font: the five fonts from `FONTS`, each option rendered in its own typeface (load the Google font stylesheets for the picker).
- Corners: Sharp, Rounded, Pill as a `Segmented` control with small shape previews.
- Appearance: Light or Dark.
- Layout: Split, Centered, Compact as three small schematic thumbnails.

Summary line example: "Inter, rounded, light, split".

- [ ] **Step 4: "Payment options"**

- "Let customers save their card" toggle (`customer.offerSave`), with one line explaining that a returning customer's saved card is passed in through the API.
- "Add a surcharge on credit cards" toggle, rendered disabled in this phase with a note that depends on state: on a test checkout, "Requires a live account with Surcharge Plus or Premium"; on a subscription checkout, "Not available for subscriptions yet"; otherwise "Available once surcharging is switched on for this demo" (phase 4 replaces this note and enables the toggle).

- [ ] **Step 5: Verify in the browser and commit**

Change every branding control and watch the preview; upload a small logo, a too-large file and a text file; type an invalid hex; add text blocks, consents and links and see them in the preview; enter a `javascript:` URL for a link and confirm the field shows the server's message and the link is not saved. Reload and confirm everything persisted. Run `bun test && bun run typecheck`.

```bash
git add -A && git commit -m "Add content, branding and payment option editor sections"
```

---

### Task 6: Get link, polish pass and end-to-end check

**Files:**
- Create: `src/web/merchant/GetLink.tsx`, `src/web/merchant/qr.ts`, `tests/qr.test.ts`
- Modify: `src/web/merchant/BuilderPage.tsx`, `src/web/merchant/HomePage.tsx`, `src/web/styles/merchant.css`, `README.md`, `package.json`

**Interfaces:**
- Produces: `qrSvg(text: string): Promise<string>` in `qr.ts` (wraps the `qrcode` package's `toString(text, { type: "svg", margin: 1 })`; test that the result starts with `<svg` and differs for different input)

- [ ] **Step 1: QR helper (TDD)**

Run: `bun add qrcode && bun add -d @types/qrcode`

- [ ] **Step 2: Get link panel**

"Get link" flushes pending saves, then opens a popover anchored to the button with: the checkout URL in a read-only field, a "Copy" button that confirms with "Copied" for two seconds, an "Open" button (new tab), and the QR code with the caption "Scan to open on a phone". If the status is `invalid`, the panel says "Fix the highlighted fields to get an up-to-date link" above the link. Escape and outside click close it.

Because the dev server usually runs on `localhost`, a phone cannot reach the URL in the QR code. When the page's host is `localhost` or `127.0.0.1`, show a one-line note under the QR code: "Phones need your computer's network address in place of localhost."

- [ ] **Step 3: Polish pass**

Go through the list page and the builder at 1440px and 1100px and fix what falls short:
- The preview is the visual focus; the editor chrome is quieter than the preview.
- Section open and close animates smoothly, and honors `prefers-reduced-motion`.
- Every control has a visible focus state and a label; the whole builder is usable by keyboard.
- No layout shift when the save state text changes.
- Long names, 10 custom fields and 50 line items do not break the editor.
- `grep -rn "—" src/` returns nothing.

- [ ] **Step 4: End-to-end check on the test gateway**

From a fresh database: open `/`, create a checkout from the "Product order" template, change the brand color, headline and one item price, add a required custom field, get the link, open it, and pay with the test card. Confirm the receipt shows the edited amount and the gateway received the custom field (server log). Then confirm the four seeded checkouts still open and render correctly. Update the README: how to use the builder, and move "builder" from "Not yet built" to "What works".

Run: `bun test && bun run typecheck`

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "Add Get link panel, builder polish and README update"
```

---

## Spec coverage for this phase

| Spec item | Task |
|---|---|
| Checkout list at `/` with "new checkout" and four templates | 1, 2 |
| Templates seed the list on first run | 1 |
| Builder with editor and live preview using the real page component | 3 |
| Changes save automatically | 3 |
| Top bar: name, test or live switch, desktop or phone toggle, Get link | 3, 6 |
| Five editor sections, collapsed to a one-line summary | 3, 4, 5 |
| Logo upload, brand color with automatic text color, font, corners, theme, layout | 5 |
| "Let customers save their card" and the surcharge toggle (disabled with notes) | 5 |
| Get link panel with URL, copy, open and QR code | 6 |
| Missing live keys reported in the builder | 1, 3 |
| Validation errors shown as field-level messages | 3, 4, 5 |

Left for later phases: the Developers panel (phase 3) and enabling surcharging (phase 4).
