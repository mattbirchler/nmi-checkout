/*
  Read-only probe of the v4 surcharge API. It makes two kinds of call, GET /customer_fees/config and
  POST /surcharge/eligibility, which create nothing at the gateway. It never submits a transaction and does
  not import the sale code. It prints no key and no response body, only the parsed results listed below.
*/
import { createSurchargeClient } from "../src/server/surcharge";
import { keysFor } from "../src/server/env";

const address = { street: "1 Market St", city: "San Francisco", state: "CA", zip: "94105" };
const AMOUNT = 2500;
const BINS = [
  { bin: "45463411", label: "Visa credit test BIN" },
  // Collect.js reports six digits for a typed card, so the same two cards are also asked by their six digit prefix.
  { bin: "454634", label: "Visa credit test BIN, first six digits" },
  { bin: "45397850", label: "Visa debit test BIN" },
  { bin: "453978", label: "Visa debit test BIN, first six digits" },
  { bin: "411111", label: "Visa test card BIN" },
];

/** Records each response's HTTP status, the one thing the client does not report. The body is passed on unread. */
const statuses: number[] = [];
const recordingFetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const res = await fetch(url, init);
  statuses.push(res.status);
  return res;
}) as typeof fetch;
const lastStatus = () => statuses.pop() ?? "no response";

const client = createSurchargeClient(recordingFetch);

for (const mode of ["live", "test"] as const) {
  console.log(`\n== ${mode} account`);
  const keys = keysFor(mode);
  if (!keys) {
    console.log(`  No ${mode} keys in .env, skipped.`);
    continue;
  }

  const account = await client.getAccount(keys.v4Key);
  console.log(`  configuration: HTTP ${lastStatus()}`);
  if (!account) console.log("  The surcharge configuration could not be read.");
  else if (!account.enabled) console.log("  Surcharging is NOT enabled on this account.");
  else console.log(`  Surcharging is enabled. Configured percent: ${account.percent ?? "none (variable plan)"}, shown as ${account.displayPercent}%.`);

  for (const { bin, label } of BINS) {
    const q = await client.quote(keys.v4Key, { amount: AMOUNT, bin, address });
    console.log(`  eligibility, ${label} ${bin}, $25.00, ${address.city} ${address.state}: HTTP ${lastStatus()}`);
    console.log(`    allowed: ${q.allowed}, percent: ${q.percent}, amount: ${q.amount} cents, applied_cap: ${q.reason}, request id present: ${q.requestId !== null}`);
  }
}
