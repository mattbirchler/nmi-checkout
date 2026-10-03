# Phase 3: Developers Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Developers tab in the builder that shows the exact API request for the checkout being edited, updates as settings change, can be run for real, and lets a developer pass a returning customer's Customer Vault ID.

**Architecture:** Pure functions turn the editor's current `CheckoutConfig` into a minimal request body (defaults stripped) and into curl, JavaScript and Python snippets. The panel renders those with a small built-in highlighter, highlights lines that changed, and posts the same body to the existing `POST /api/checkouts`. One new merchant-side route returns the saved card for a checkout so the builder preview can show it.

**Tech Stack:** As phases 1 and 2. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-10-03-nmi-checkout-design.md` (section "Developers panel").

## Global Constraints

- All phase 1 and phase 2 constraints still hold: integer cents, secrets never reach the browser, the Customer Vault ID never reaches the customer-facing checkout page or its `/public` endpoint, commit after every task on `checkout-concept` (messages end with the session trailer line), never merge, never print `.env` values, no em dashes in user-facing text.
- Never submit a sale on a live-mode checkout.
- The request shown must be the truth: posting it to `POST /api/checkouts` must create a checkout whose parsed configuration equals the one being edited (except `name`, which may be given a suffix on run).
- The snippets must never contain a key or secret. This API has no authentication in the concept; the snippets include a comment line saying a real integration would send an API key header.
- Merchant interface styles stay in `merchant.css` under `:where(.merchant)`.

## Review Focus

1. A configuration value containing quotes, backslashes, newlines, `$`, backticks or non-ASCII text must produce snippets that are valid shell, JavaScript and Python and that send exactly that value. (Task 1 tests.)
2. Stripping defaults must never change meaning: parsing the minimal body must give back the full configuration for every charge type and for arrays that were emptied on purpose. (Task 1 round-trip tests.)
3. "Run request" on an invalid draft must show the API's 422 response with its field errors, not create anything and not break the panel. (Task 2.)
4. A Customer Vault ID that does not exist must show "No saved card found for that ID" in the builder, and the checkout must still work with new card entry. (Task 2.)
5. Rapid edits must not make the changed-line highlight flicker across the whole block or leave lines highlighted forever. (Task 2.)

---

### Task 1: Request generation

**Files:**
- Create: `src/web/merchant/dev/request.ts`, `src/web/merchant/dev/snippets.ts`, `src/web/merchant/dev/lineDiff.ts`, `tests/devRequest.test.ts`, `tests/devSnippets.test.ts`, `tests/lineDiff.test.ts`

**Interfaces:**
- Consumes: `CheckoutConfig`, `parseConfig`
- Produces:
  - `minimalBody(config: CheckoutConfig): Record<string, unknown>`: the smallest object that `parseConfig` turns back into `config`. Always includes `name` and `charge` (with the charge's own defaults stripped, `type` kept). A top-level section is omitted when it equals its defaults. Arrays are kept whole when they differ from the default. Key order is stable and readable: `name`, `mode`, `charge`, `fields`, `content`, `branding`, `customer`, `surcharge`.
  - `toJson(body): string` pretty-printed with two-space indent
  - `toCurl(origin: string, body): string`, `toJavaScript(origin: string, body): string`, `toPython(origin: string, body): string`
  - `changedLines(before: string, after: string): number[]` (zero-based line indexes in `after` that are new or different, using a longest-common-subsequence over lines)

- [ ] **Step 1: `minimalBody` (TDD)**

Compute defaults by parsing `{ name: "x", charge: <the same charge with only its required keys> }` and comparing deeply, so the function follows the schema with no hand-kept list. Tests:
- Round trip for each of the four templates and for a configuration with every section customized: `parseConfig(minimalBody(c))` succeeds and deep-equals `c`.
- A default checkout yields only `name` and `charge`.
- Changing only `branding.color` yields `branding: { color }` and nothing else from branding.
- A content block list emptied on purpose where the default is already empty is omitted; a custom field list with one field is kept whole.
- `customer.vaultId` set yields `customer: { vaultId }`.
- Key order as specified.

- [ ] **Step 2: Snippets (TDD)**

- curl: `curl -X POST <origin>/api/checkouts \` then `-H "Content-Type: application/json" \` then `-d '<json>'`, with single quotes inside the JSON escaped for a POSIX shell (`'\''`).
- JavaScript: a `fetch` call with `JSON.stringify(<object literal>)`, `await res.json()`, and a final `console.log(checkout.url)`.
- Python: `requests.post(url, json=<dict literal>)` using Python literals (`True`, `False`, `None`), then `print(response.json()["url"])`.
- Each starts with a comment line: "Concept API. A production integration would also send your API key."
- Tests: the curl string executed through `sh -c` with `curl` replaced by a script that prints its `-d` argument yields JSON equal to the body, for a body containing `'`, `"`, `\`, a newline, `$HOME`, a backtick and "café"; the JavaScript snippet's object literal evaluates (with `new Function`) to the body; the Python literal contains `True`/`None` and no `true`/`null`, and round-trips through `python3 -c` when `python3` is available (skip that assertion when it is not).

- [ ] **Step 3: Line diff (TDD)**

Tests: identical text gives `[]`; one changed value gives that line; an inserted block gives its lines only and does not mark the unchanged lines after it; a removed block marks nothing.

- [ ] **Step 4: Verify and commit**

Run: `bun test && bun run typecheck`

```bash
git add -A && git commit -m "Add API request and snippet generation for the Developers panel"
```

---

### Task 2: Developers panel and saved card preview

**Files:**
- Create: `src/web/merchant/dev/DevelopersPanel.tsx`, `src/web/merchant/dev/CodeBlock.tsx`, `src/web/merchant/dev/highlight.ts`, `tests/highlight.test.ts`
- Modify: `src/server/app.ts`, `tests/api.test.ts`, `src/web/merchant/api.ts`, `src/web/merchant/BuilderPage.tsx`, `src/web/merchant/Preview.tsx`, `src/web/styles/merchant.css`, `README.md`

**Interfaces:**
- Consumes: Task 1's functions, `useCheckoutEditor`, `merchantApi`
- Produces:
  - `GET /api/checkouts/:id/saved-card` → `{ savedCard: { brand, last4, exp } | null }` (merchant-side; looks up the checkout's `customer.vaultId` with the gateway; `null` when there is no vault ID, no keys, or no such customer; never returns the vault ID or BIN)
  - `tokenize(code: string, language: "json" | "shell" | "javascript" | "python"): { text: string; kind: "plain" | "string" | "number" | "keyword" | "key" | "comment" | "punct" }[][]` (one array of tokens per line; joining all `text` values with newlines reproduces the input exactly)

- [ ] **Step 1: Saved card route (TDD)**

Tests with the stub gateway: `vault_ok` returns the card and the response text does not contain `vault_ok` or the BIN; an unknown ID returns `null`; a checkout with no vault ID returns `null`; an unknown checkout is 404.

- [ ] **Step 2: Highlighter (TDD)**

A small tokenizer, not a full parser. Tests: joining tokens reproduces the input for each of the four languages on real snippet output; JSON keys are `key` and string values are `string`; comment lines are `comment`; numbers and `true`/`false`/`null`/`True`/`False`/`None` are classified.

- [ ] **Step 3: Panel**

The builder's "Developers" tab (a placeholder since phase 2) now shows, top to bottom:
1. One sentence: "Everything you set in the editor is one API call. This is the request for this checkout."
2. Language tabs: curl, JavaScript, Python. The choice persists while the builder is open.
3. The code block: dark surface, monospaced, line numbers, horizontal scroll for long lines, and a "Copy" button that confirms with "Copied". It renders `tokenize` output. When the configuration changes, lines returned by `changedLines` get a highlight that fades over about 1.2 seconds. Under `prefers-reduced-motion` the highlight shows without animating. The highlight is driven by the last valid configuration, the same one the preview uses.
4. "Returning customer": a text field "Customer Vault ID" bound to `customer.vaultId` (empty means null), with helper text "Pass a customer's vault ID and their saved card is offered at checkout." Beneath it, a status line driven by the saved-card route, debounced: "Visa ending in 1111 will be offered" or "No saved card found for that ID".
5. "Run request": posts the minimal body to `POST /api/checkouts` (with `name` suffixed " (API)" so it is distinguishable in the list) and shows the response beneath: the status line (`201 Created` or `422 Unprocessable Entity`), the JSON body in a second code block, and on success an "Open checkout" link and "Copy link" button for the returned `url`. A note says "This created a new checkout. It appears in your list." While the request runs the button shows progress and is disabled.

The Editor and Developers tabs share the pane; switching tabs keeps scroll position and editor section state. The preview stays visible beside both.

- [ ] **Step 4: Saved card in the preview**

When `customer.vaultId` is set and the saved-card route returns a card, `Preview` passes it as the `savedCard` of the preview's `PublicCheckout`, so the preview shows the saved card preselected with "Use a different card", exactly as a customer would see. When it returns `null`, the preview shows new card entry.

- [ ] **Step 5: Verify in the browser and commit**

- Edit the brand color, the amount and a custom field in the Editor tab, switch to Developers and confirm the request reflects them; with Developers open in a wide window, change settings and watch only the changed lines highlight.
- Copy the curl snippet and run it in a shell against the dev server; confirm it creates a checkout that renders the same as the one edited.
- "Run request" on a valid draft (201, link opens the new checkout) and on an invalid draft (clear the amount, 422 with the field error shown).
- Create a saved card on the test gateway: pay a test checkout that offers saving with the test card `4111111111111111`, read the generated vault ID from the server log line `[pay] <paymentId> saved card to vault <vaultId>`, enter it in "Customer Vault ID", and confirm the status line and the preview show the saved card; open the real checkout link and pay with the saved card on test. Then enter a made-up ID and confirm "No saved card found for that ID".
- Update the README: the Developers panel in "What works", and a short "API" section with the curl example for a fixed-amount checkout.

Run: `bun test && bun run typecheck`

```bash
git add -A && git commit -m "Add Developers panel with live request, run and saved card preview"
```

---

## Spec coverage for this phase

| Spec item | Task |
|---|---|
| The exact `POST /api/checkouts` request for the current configuration, updating as settings change, with changed lines highlighted | 1, 2 |
| Tabs for curl, JavaScript and Python | 1, 2 |
| "Run request" sends it and shows the real response with the checkout link | 2 |
| A Customer Vault ID field; setting it makes the preview show that customer's saved card | 2 |
| Validation failures shown as the API response | 2 |
