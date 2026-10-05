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

test("a vault customer that is missing gives null, and a gateway that cannot be reached throws", async () => {
  expect(await createGateway(stub("<nm_response><customer_vault></customer_vault></nm_response>")).getVaultCustomer("k", "x")).toBeNull();
  // Not the same answer: "no such customer" is known, and this is not. Callers decide what a failure means.
  const down = createGateway((async () => { throw new Error("down"); }) as unknown as typeof fetch);
  await expect(down.getVaultCustomer("k", "x")).rejects.toBeInstanceOf(GatewayUnreachable);
});

test("keysFor", () => {
  const env = { TEST_API: "a", TEST_V4: "b", TEST_PUBLIC: "c", LIVE_API: "d" };
  expect(keysFor("test", env)).toEqual({ securityKey: "a", v4Key: "b", tokenizationKey: "c" });
  expect(keysFor("live", env)).toBeNull();
  // The test account does not surcharge, so it needs no v4 key. The live one still does.
  expect(keysFor("test", { TEST_API: "a", TEST_PUBLIC: "c" })).toEqual({ securityKey: "a", v4Key: "", tokenizationKey: "c" });
  expect(keysFor("live", { LIVE_API: "a", LIVE_PUBLIC: "c" })).toBeNull();
});

test("add_subscription falls back to transactionid for subscriptionId", async () => {
  const r = await createGateway(stub("response=1&responsetext=Subscription+added&transactionid=555&response_code=100"))
    .transact("k", { recurring: "add_subscription" });
  expect(r.subscriptionId).toBe("555");
});

test("subscription_id wins over transactionid on add_subscription", async () => {
  const r = await createGateway(stub("response=1&transactionid=555&subscription_id=77"))
    .transact("k", { recurring: "add_subscription" });
  expect(r.subscriptionId).toBe("77");
});

test("a plain sale never gets a subscriptionId from transactionid", async () => {
  const r = await createGateway(stub("response=1&transactionid=555&response_code=100"))
    .transact("k", { type: "sale", amount: "1.00" });
  expect(r.subscriptionId).toBeNull();
});

test("a key check is a query that charges nothing, and tells a known key from an unknown one", async () => {
  let url = "", sent = "";
  const known = createGateway(stub("<?xml version=\"1.0\"?>\n<nm_response><customer_vault></customer_vault></nm_response>",
    (u, init) => { url = u; sent = String(init.body); }));
  expect(await known.checkKey("key123")).toBe(true);
  expect(url).toBe("https://secure.nmi.com/api/query.php");
  expect(new URLSearchParams(sent).get("report_type")).toBe("customer_vault");
  expect(sent).not.toContain("sale");

  const unknown = createGateway(stub("<nm_response>\n\t<error_response>Specified API key not found REFID:1</error_response>\n</nm_response>"));
  expect(await unknown.checkKey("nope")).toBe(false);
  // Some other complaint is not a verdict on the key, either way.
  const other = createGateway(stub("<nm_response><error_response>Too many requests REFID:1</error_response></nm_response>"));
  await expect(other.checkKey("key123")).rejects.toBeInstanceOf(GatewayUnreachable);
  await expect(createGateway(stub("<html>Bad gateway</html>")).checkKey("key123")).rejects.toBeInstanceOf(GatewayUnreachable);
});
