import { test, expect, afterEach, beforeEach } from "bun:test";
import { startTestServer, stubSurcharge, json, STUB_KEYS, STUB_LIVE_KEYS } from "./helpers";

/*
  The page sends the total it showed (before any surcharge) as `expectedTotal`. A checkout edited after the page
  loaded has another total, and the server refuses to charge it. Every body here names its own `expectedTotal`,
  the one a page loaded before the edit would send.
*/

let s: ReturnType<typeof startTestServer>;
const realLog = console.log;
beforeEach(() => { console.log = () => {}; });
afterEach(() => { console.log = realLog; s?.stop(); });

const CHANGED = { status: "checkout_changed", message: "This checkout has changed. Reload the page to see the latest details." };
const ADDRESS = { address1: "1 Market St", city: "San Francisco", state: "CA", zip: "94105", country: "US" };

async function checkout(config: object) {
  const res = await fetch(`${s.url}/api/checkouts`, json("POST", { name: "x", ...config }));
  expect(res.status).toBe(201);
  return (await res.json() as any).id as string;
}
const patch = async (id: string, body: object) => {
  expect((await fetch(`${s.url}/api/checkouts/${id}`, json("PATCH", body))).status).toBe(200);
};
const body = (expectedTotal: number | undefined, extra: object = {}) => ({
  attemptId: crypto.randomUUID(), paymentToken: "tok_1", name: "Ada Lovelace", email: "ada@example.com",
  card: { brand: "visa", last4: "1111" }, ...(expectedTotal === undefined ? {} : { expectedTotal }), ...extra,
});
const pay = async (id: string, b: object) => {
  const res = await fetch(`${s.url}/api/checkouts/${id}/pay`, json("POST", b));
  return { status: res.status, data: await res.json() as any };
};
/** Nothing went to the gateway and nothing was stored for the attempt. */
function expectUntouched(attemptId: string) {
  expect(s.calls).toHaveLength(0);
  expect(s.db.getPaymentByAttempt(attemptId)).toBeNull();
}

test("edited between load and pay: a fixed amount changed under an open page is not charged", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 2500 } });
  await patch(id, { charge: { amount: 5000 } });
  const stale = body(2500);
  const r = await pay(id, stale);
  expect(r.status).toBe(409);
  expect(r.data).toEqual(CHANGED);
  expectUntouched(stale.attemptId);

  // The attempt was not used up: the same one pays once the page has the new total.
  const reloaded = await pay(id, { ...stale, expectedTotal: 5000 });
  expect(reloaded.status).toBe(200);
  expect(s.calls).toHaveLength(1);
  expect(s.calls[0]!.amount).toBe("50.00");
});

test("an edit that leaves the total alone does not stop a payment", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 2500 } });
  await patch(id, { content: { headline: "A new headline" }, branding: { color: "#112233" } });
  const r = await pay(id, body(2500));
  expect(r.status).toBe(200);
  expect(s.calls[0]!.amount).toBe("25.00");
});

test("items: a changed price, quantity, tax or shipping is each refused", async () => {
  const items = [{ name: "Mug", unitAmount: 1200, quantity: 2 }];
  const edits: object[] = [
    { charge: { items: [{ name: "Mug", unitAmount: 1300, quantity: 2 }] } },
    { charge: { items: [{ name: "Mug", unitAmount: 1200, quantity: 3 }] } },
    { charge: { tax: 199 } },
    { charge: { shipping: 0 } },
  ];
  for (const edit of edits) {
    s = startTestServer();
    const id = await checkout({ charge: { type: "items", items, tax: 198, shipping: 500 } });
    await patch(id, edit);
    const stale = body(3098);
    const r = await pay(id, stale);
    expect(r.status).toBe(409);
    expect(r.data).toEqual(CHANGED);
    expectUntouched(stale.attemptId);
    s.stop();
  }
  // Renaming an item changes no total.
  s = startTestServer();
  const id = await checkout({ charge: { type: "items", items, tax: 198, shipping: 500 } });
  await patch(id, { charge: { items: [{ name: "Cup", unitAmount: 1200, quantity: 2 }] } });
  expect((await pay(id, body(3098))).status).toBe(200);
  expect(s.calls[0]).toMatchObject({ amount: "30.98", tax: "1.98", shipping: "5.00" });
});

test("custom amount: a minimum raised above the entered amount is still the validation error, and an unchanged amount pays", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "custom", minimum: 500 } });
  await patch(id, { charge: { minimum: 2000 } });
  const low = body(1000, { customAmount: 1000 });
  const r = await pay(id, low);
  expect(r.status).toBe(422);
  expect(r.data).toEqual({ status: "invalid", errors: [{ field: "customAmount", message: "The minimum amount is $20.00" }] });
  expectUntouched(low.attemptId);

  // The minimum moved, the customer's amount is still allowed and still the one on the page.
  const ok = await pay(id, body(2500, { customAmount: 2500 }));
  expect(ok.status).toBe(200);
  expect(s.calls[0]!.amount).toBe("25.00");
});

test("custom amount: the total the page showed must be the amount it sends", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "custom", minimum: 500 } });
  const r = await pay(id, body(1000, { customAmount: 2500 }));
  expect(r.status).toBe(409);
  expect(r.data).toEqual(CHANGED);
  expect(s.calls).toHaveLength(0);
});

test("subscription: a changed amount is refused before the sale or the schedule", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "subscription", amount: 1900, interval: "month", payments: 12 } });
  await patch(id, { charge: { amount: 2900 } });
  const stale = body(1900);
  const r = await pay(id, stale);
  expect(r.status).toBe(409);
  expect(r.data).toEqual(CHANGED);
  expectUntouched(stale.attemptId);
});

test("a paid attempt replays as paid even when the checkout changed afterwards", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 2500 } });
  const b = body(2500);
  const first = await pay(id, b);
  expect(first.data.status).toBe("paid");
  await patch(id, { charge: { amount: 5000 } });
  const again = await pay(id, b);
  expect(again).toEqual(first);
  expect(s.calls).toHaveLength(1);
});

test("the checkout is deleted between load and pay: not available, nothing charged", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 2500 } });
  expect((await fetch(`${s.url}/api/checkouts/${id}`, { method: "DELETE" })).status).toBe(204);
  const b = body(2500);
  const r = await pay(id, b);
  expect(r.status).toBe(404);
  expect(r.data).toEqual({ status: "error", message: "This checkout isn't available." });
  expectUntouched(b.attemptId);
});

test("expectedTotal is required and must be a whole number of cents", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 2500 } });
  for (const b of [body(undefined), body(25.5), body(-1), body(100_000_000), body(undefined, { expectedTotal: "2500" })]) {
    const r = await pay(id, b);
    expect(r.status).toBe(422);
    expect(r.data.status).toBe("invalid");
    expect(r.data.errors.map((e: { field: string }) => e.field)).toEqual(["expectedTotal"]);
  }
  expect(s.calls).toHaveLength(0);
});

test("expectedTotal is only compared: the amount charged is always the server's own", async () => {
  s = startTestServer();
  const id = await checkout({ charge: { type: "fixed", amount: 2500 } });
  // A browser that names a smaller total gets nothing charged, not a smaller charge.
  const r = await pay(id, body(1));
  expect(r.status).toBe(409);
  expect(s.calls).toHaveLength(0);
});

// ---- with surcharging -----------------------------------------------------------------------------------------

const bothModes = (mode: "test" | "live") => (mode === "live" ? STUB_LIVE_KEYS : STUB_KEYS);
/** A live checkout for $25.00 with surcharging on. The stub quotes every card 3%, rounded down: 75 cents here. */
const surchargeOn = { mode: "live", charge: { type: "fixed", amount: 2500 }, fields: { billingAddress: "required" }, surcharge: { enabled: true } };
const withCard = (expectedTotal: number, extra: object = {}) => body(expectedTotal, { billing: ADDRESS, bin: "45463411", ...extra });

test("expectedTotal is the total before the surcharge", async () => {
  const surcharge = stubSurcharge();
  s = startTestServer({ keysFor: bothModes, surcharge });
  const id = await checkout(surchargeOn);
  // A page that sent the total with the surcharge in it is not charged, and no quote is asked for.
  const wrong = await pay(id, withCard(2575, { surcharge: 75 }));
  expect(wrong.status).toBe(409);
  expect(wrong.data).toEqual(CHANGED);
  expect(surcharge.quoteCalls).toHaveLength(0);
  expect(s.calls).toHaveLength(0);

  const ok = await pay(id, withCard(2500, { surcharge: 75 }));
  expect(ok.status).toBe(200);
  expect(s.calls[0]).toMatchObject({ amount: "25.75", surcharge: "0.75" });
});

test("a changed amount on a surcharging checkout is the checkout-changed answer, before any quote", async () => {
  const surcharge = stubSurcharge();
  s = startTestServer({ keysFor: bothModes, surcharge });
  const id = await checkout(surchargeOn);
  await patch(id, { charge: { amount: 5000 } });
  const stale = withCard(2500, { surcharge: 75 });
  const r = await pay(id, stale);
  expect(r.status).toBe(409);
  expect(r.data).toEqual(CHANGED);
  expect(surcharge.quoteCalls).toHaveLength(0);
  expectUntouched(stale.attemptId);
});

test("surcharging switched off, or the mode switched, between load and pay is still the changed-surcharge answer", async () => {
  for (const edit of [{ surcharge: { enabled: false } }, { mode: "test", surcharge: { enabled: false } }]) {
    s = startTestServer({ keysFor: bothModes, surcharge: stubSurcharge() });
    const id = await checkout(surchargeOn);
    await patch(id, edit);
    const stale = withCard(2500, { surcharge: 75 });
    const r = await pay(id, stale);
    expect(r.status).toBe(409);
    expect(r.data).toEqual({
      status: "surcharge_changed", surcharge: 0, percent: null, total: 2500,
      message: "The total changed. Review it and confirm your payment.",
    });
    expectUntouched(stale.attemptId);
    s.stop();
  }
});
