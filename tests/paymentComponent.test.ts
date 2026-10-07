import { test, expect, afterEach, beforeEach } from "bun:test";
import { asShown, json, startTestServer } from "./helpers";
import { offeredWallets, parseConfig } from "../src/shared/config";
import { cardFromLookup } from "../src/web/checkout/usePaymentComponent";
import { paymentAppearance } from "../src/web/checkout/paymentAppearance";
import { fieldErrors, initialValues, toPayBody } from "../src/web/checkout/formState";
import { toPublicCheckout } from "../src/shared/public";

let s: ReturnType<typeof startTestServer>;
const realLog = console.log;
beforeEach(() => { console.log = () => {}; });
afterEach(() => { console.log = realLog; s?.stop(); });

const config = (extra: object = {}) => {
  const r = parseConfig({ name: "x", charge: { type: "fixed", amount: 2500 }, ...extra });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.config;
};
const create = async (body: object) => (await (await fetch(`${s.url}/api/checkouts`, json("POST", { name: "x", ...body }))).json() as any).id as string;
const pay = async (id: string, body: object) => {
  const res = await fetch(`${s.url}/api/checkouts/${id}/pay`, json("POST", asShown(s.db, id, {
    attemptId: crypto.randomUUID(), paymentToken: "tok_1", email: "ada@example.com", ...body,
  })));
  return { status: res.status, data: await res.json() as any };
};

test("both wallets are offered unless switched off, and neither on a subscription or with a surcharge", () => {
  expect(offeredWallets(config())).toEqual(["apple-pay", "google-pay"]);
  expect(offeredWallets(config({ wallets: { applePay: false } }))).toEqual(["google-pay"]);
  expect(offeredWallets(config({ wallets: { applePay: false, googlePay: false } }))).toEqual([]);
  expect(offeredWallets(config({ charge: { type: "subscription", amount: 2900, interval: "month" } }))).toEqual([]);
  expect(offeredWallets(config({ mode: "live", fields: { billingAddress: "required" }, surcharge: { enabled: true } }))).toEqual([]);
});

test("a lookup names a card only with a BIN, and its own surcharge figure is never carried", () => {
  const card = { number: "411111******1111", bin: "411111", exp: "1029", type: "visa", category: "credit", hash: "", surcharge: { allowed: true, max_percent: 3, max_amount: 0.75, currency: "USD", applied_cap: "legal_cap", request_id: "r" } };
  expect(cardFromLookup({ card, check: {} as any })).toEqual({ bin: "411111", type: "visa", category: "credit", last4: "1111" });
  // "unknown" is the component saying it cannot tell credit from debit, which is the same as not saying.
  expect(cardFromLookup({ card: { ...card, category: "unknown" }, check: {} as any })!.category).toBeUndefined();
  expect(cardFromLookup({ card: { ...card, bin: null }, check: {} as any })).toBeNull();
  expect(cardFromLookup(undefined)).toBeNull();
});

test("the component is handed the checkout's own colors, corners and typeface", () => {
  const a = paymentAppearance(config({ branding: { color: "#1F4D3A", theme: "dark", corners: "sharp", font: "Manrope" } }).branding);
  expect(a.theme).toBe("dark");
  expect(a.radiusSize).toBe("none");
  expect(a.customTheme!.colors!.primary.default).toBe("#1F4D3A");
  expect(a.customTheme!.colors!.background).toBe("#0F1216");
  expect(a.customTheme!.typography!.font.sans).toContain("Manrope");
  expect(paymentAppearance(config({ branding: { corners: "pill" } }).branding).radiusSize).toBe("larger");
});

test("a wallet payment needs no name on a card, in the form or in the body it sends", () => {
  const c = toPublicCheckout("co_1", config(), "pk", null);
  const v = { ...initialValues(c), email: "ada@example.com" };
  expect(fieldErrors(v, c)).toEqual({ name: "Enter the name on the card" });
  expect(fieldErrors(v, c, true)).toEqual({});
  const body = toPayBody({ ...v, saveCard: true }, { ...c, offerSave: true }, { attemptId: "a", paymentToken: "t", wallet: true }) as any;
  expect(body).toMatchObject({ wallet: true, paymentToken: "t", saveCard: false });
  expect("wallet" in (toPayBody(v, c, { attemptId: "a", paymentToken: "t" }) as any)).toBe(false);
});

test("the public view lists the wallets the page may draw", async () => {
  s = startTestServer();
  const both = await create({ charge: { type: "fixed", amount: 2500 } });
  expect((await (await fetch(`${s.url}/api/checkouts/${both}/public`)).json() as any).wallets).toEqual(["apple-pay", "google-pay"]);
  const sub = await create({ charge: { type: "subscription", amount: 2900, interval: "month" } });
  expect((await (await fetch(`${s.url}/api/checkouts/${sub}/public`)).json() as any).wallets).toEqual([]);
});

test("a wallet payment is charged without a name, and its card is never kept", async () => {
  s = startTestServer();
  const id = await create({ charge: { type: "fixed", amount: 2500 }, customer: { offerSave: true } });
  const r = await pay(id, { wallet: true, saveCard: true, card: { brand: "visa", last4: "1111" } });
  expect(r.data.status).toBe("paid");
  expect(s.calls[0]).toMatchObject({ type: "sale", amount: "25.00", payment_token: "tok_1" });
  for (const key of ["customer_vault", "customer_vault_id", "stored_credential_indicator"]) expect(key in s.calls[0]!).toBe(false);

  // The same body as a card payment is asked for the name.
  const typed = await pay(id, {});
  expect(typed.status).toBe(422);
  expect(typed.data.errors).toEqual([{ field: "name", message: "Enter the name on the card" }]);
});

test("a wallet payment is refused where the checkout offers no wallet", async () => {
  s = startTestServer();
  for (const body of [
    { charge: { type: "fixed", amount: 2500 }, wallets: { applePay: false, googlePay: false } },
    { charge: { type: "subscription", amount: 2900, interval: "month" } },
  ]) {
    const r = await pay(await create(body), { wallet: true });
    expect(r.status).toBe(422);
    expect(r.data.errors).toEqual([{ field: "payment", message: "This checkout doesn't take Apple Pay or Google Pay. Pay with a card instead." }]);
  }
  expect(s.calls).toHaveLength(0);
});
