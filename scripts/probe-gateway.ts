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

// The gateway does not return a generated vault ID, so we supply our own.
const vaultId = `probe-${Date.now()}`;
const vaulted = await gw.transact(keys.securityKey, {
  type: "sale", amount: "11.00", ...card, customer_vault: "add_customer", customer_vault_id: vaultId,
  stored_credential_indicator: "stored", initiated_by: "customer", first_name: "Probe", last_name: "Customer",
});
show("3. sale + add to vault with our own ID (expect approved)", vaulted);

if (vaulted.status === "approved") {
  show("4. vault lookup (expect brand, last4, exp, bin)", await gw.getVaultCustomer(keys.securityKey, vaultId));
  show("5. sale with saved card (expect approved)", await gw.transact(keys.securityKey, {
    type: "sale", amount: "12.00", customer_vault_id: vaultId,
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
