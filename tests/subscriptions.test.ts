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

test("names the gateway escaped for XML are read back as they were typed", () => {
  const xml = `<nm_response><plan><plan_id>ab</plan_id><plan_name>Gold &amp; Silver &lt;Plus&gt; &quot;A&quot; &apos;B&apos; &#38; &#x26;</plan_name><plan_amount>10.00</plan_amount><day_frequency>30</day_frequency></plan></nm_response>`;
  expect(parsePlans(xml)[0]!.name).toBe(`Gold & Silver <Plus> "A" 'B' & &`);
  // An escaped ampersand stays an ampersand: it is decoded once, not twice.
  expect(parsePlans(xml.replace(/<plan_name>.*<\/plan_name>/, "<plan_name>&amp;lt;</plan_name>"))[0]!.name).toBe("&lt;");
});
