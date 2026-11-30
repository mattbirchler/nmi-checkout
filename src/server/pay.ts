import { lineItemParams, lineItems } from "./lineItems";
import type { CheckoutConfig } from "../shared/config";
import { AmountError, MAX_AMOUNT, computeTotals, toGatewayAmount, type Totals } from "../shared/amount";
import { frequencyParams, gatewayDate, nextBillingDate, recurs } from "../shared/schedule";
import { payBodySchema, validateSubmission, type PayBody } from "../shared/submission";
import type { PayResponse } from "../shared/public";
import { customerMessage, GatewayUnreachable } from "./gateway";
import { newId, type PaymentRow, type ReceiptSnapshot } from "./db";
import type { Deps } from "./app";
import { surchargeCeiling, type SurchargeClient } from "./surcharge";

const UNKNOWN = "We couldn't confirm whether your payment went through. Please contact the merchant before trying again.";
const IN_PROGRESS = "This payment is already being processed.";

const SURCHARGE_CHANGED = "The total changed. Review it and confirm your payment.";
const CHECKOUT_CHANGED = "This checkout has changed. Reload the page to see the latest details.";
const SAVED_CARD_UNREACHABLE = "We couldn't reach your saved card. Try again, or use a different card.";

/**
  How long a payment may stay pending before it is taken to have been abandoned mid-sale (the server stopped or
  was reloaded while the gateway was being asked). Far longer than a sale can run: the gateway client gives up
  on each of its calls after 30 seconds.
*/
export const STALE_PENDING_MS = 120_000;

type Result = { status: number; body: PayResponse };

/** The surcharge the server will charge, in cents. `requestId` is the gateway's id for the check, for the log and the row only. */
export type ServerSurcharge = { amount: number; percent: number | null; reason: string; requestId: string | null };
const NO_SURCHARGE: ServerSurcharge = { amount: 0, percent: null, reason: "unavailable", requestId: null };

/**
  How long a quote may take before the sale goes ahead without a surcharge. The gateway client's own request limit
  is shorter, so this is the backstop. The checkout page stops waiting for its quote sooner still (4 seconds, in
  the page's api.ts) and lets the customer pay; this check then runs again at payment.
*/
export const SURCHARGE_LIMIT_MS = 9_000;

/**
  The server's own figure for a card, and the only one that is ever charged or shown as a quote. Without a BIN or
  a full address there is nothing to ask, and a check that fails in any way is no surcharge: it never stops a sale.
  Three limits hold here whatever client is plugged in: a quote that has not come within `limitMs` is no surcharge,
  so is one over the 4% ceiling, and so is one that would take the charge past the largest amount.
*/
export async function serverSurcharge(
  client: SurchargeClient, v4Key: string,
  input: { amount: number; bin: string | null | undefined; billing: { address1: string; city: string; state: string; zip: string } },
  limitMs: number = SURCHARGE_LIMIT_MS,
): Promise<ServerSurcharge> {
  const { amount: base, bin, billing } = input;
  if (!bin || !billing.address1 || !billing.city || !billing.state || !billing.zip) return NO_SURCHARGE;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), limitMs); });
    const q = await Promise.race([
      client.quote(v4Key, {
        amount: base, bin, address: { street: billing.address1, city: billing.city, state: billing.state, zip: billing.zip },
      }),
      late,
    ]);
    if (q === null) return NO_SURCHARGE;
    if (!q.allowed) return { amount: 0, percent: null, reason: q.reason, requestId: q.requestId };
    if (!Number.isSafeInteger(q.amount) || q.amount < 1) return NO_SURCHARGE;
    if (q.amount > surchargeCeiling(base) || base + q.amount > MAX_AMOUNT) return NO_SURCHARGE;
    // The page always needs a rate to show beside the amount, so a quote without one gets it from the amounts.
    const percent = q.percent ?? Math.round(q.amount / base * 10_000) / 100;
    return { amount: q.amount, percent, reason: q.reason, requestId: q.requestId };
  } catch {
    // Nothing from the error is logged: the request carried the v4 key.
    return NO_SURCHARGE;
  } finally {
    clearTimeout(timer);
  }
}

/**
  The PO number and order ID of a payment. Each is the merchant's own when the checkout was made with one, and
  otherwise the customer's, only when the checkout asks for it: a switched-off field is not on the page.
*/
function references(config: CheckoutConfig, body?: Pick<PayBody, "poNumber" | "orderId">): { poNumber: string; orderId: string } {
  return {
    poNumber: config.references.poNumber || (body && config.fields.poNumber !== "off" ? body.poNumber : ""),
    orderId: config.references.orderId || (body && config.fields.orderId !== "off" ? body.orderId : ""),
  };
}

/** The slot that carries this app's payment ID when the customer's own order ID has taken its usual place. Custom fields use 1 to 10. */
const PAYMENT_ID_FIELD = "merchant_defined_field_20";

function splitName(name: string): [string, string] {
  const parts = name.trim().split(/\s+/);
  return [parts[0] ?? "", parts.slice(1).join(" ")];
}

const unknown = (): Result => ({ status: 502, body: { status: "unknown", message: UNKNOWN } });
const inProgress = (): Result => ({ status: 409, body: { status: "in_progress", message: IN_PROGRESS } });

/** What the receipt needs from the configuration and the surcharge, taken when the payment is made. */
export function receiptSnapshot(
  config: CheckoutConfig, surcharge: Pick<ServerSurcharge, "amount" | "percent"> = NO_SURCHARGE,
  body?: Pick<PayBody, "poNumber" | "orderId">,
): ReceiptSnapshot {
  const refs = references(config, body);
  return {
    ...(refs.poNumber ? { poNumber: refs.poNumber } : {}), ...(refs.orderId ? { orderId: refs.orderId } : {}),
    headline: config.content.headline, thankYou: config.content.thankYou,
    branding: config.branding, mode: config.mode,
    // Only a charge that is taken again has an interval to show. A subscription of one payment is a single payment.
    interval: config.charge.type === "subscription" && recurs(config.charge) ? config.charge.interval : null,
    surcharge: surcharge.amount, surchargePercent: surcharge.amount ? surcharge.percent : null,
    successUrl: config.redirects.successUrl,
  };
}

/**
  The merchant's success link for a payment, with the payment and the gateway's transaction named in its query.
  They are there so the merchant's page can look the payment up, and prove nothing on their own: anyone can
  type an address.
*/
export function successRedirect(successUrl: string, p: Pick<PaymentRow, "id" | "transactionId">): string {
  const url = new URL(successUrl);
  url.searchParams.set("payment_id", p.id);
  if (p.transactionId) url.searchParams.set("transaction_id", p.transactionId);
  return url.toString();
}

/**
  The response an earlier request with the same attempt id got, or would get. A row still pending long after any
  sale could be running will never be finished by the request that made it. Whether the card was charged is not
  known, so the row is marked unknown here and answered as unknown from now on.
*/
function replay(db: Deps["db"], checkoutId: string, p: PaymentRow, now: Date): Result {
  // An attempt id is only ever valid on the checkout it first paid. Say nothing about the other payment.
  if (p.checkoutId !== checkoutId) return inProgress();
  switch (p.status) {
    case "paid": {
      const successUrl = p.snapshot?.successUrl;
      return {
        status: 200,
        body: {
          status: "paid", paymentId: p.id, receiptUrl: `/c/${checkoutId}/success?payment=${p.id}`,
          ...(successUrl ? { redirectUrl: successRedirect(successUrl, p) } : {}),
        },
      };
    }
    case "failed":
      return { status: 402, body: { status: p.failureKind ?? "declined", message: p.message ?? "Your card was declined." } };
    case "unknown":
      return unknown();
    case "pending":
      if (now.getTime() - Date.parse(p.createdAt) <= STALE_PENDING_MS) return inProgress();
      console.error(`[pay] ${p.id} was still pending after ${STALE_PENDING_MS / 1000} seconds, so its outcome is unknown`);
      db.updatePayment(p.id, { status: "unknown", message: UNKNOWN });
      return unknown();
  }
}

export function saleParams(
  config: CheckoutConfig, body: PayBody, totals: Totals, paymentId: string, ip: string, useSaved: boolean,
  newVaultId: string | null = null, surcharge = 0,
): Record<string, string> {
  const [first, last] = splitName(body.name);
  const refs = references(config, body);
  const p: Record<string, string> = {
    type: "sale",
    // The gateway takes the whole charge as `amount`, and the surcharge's share of it again under its own name.
    amount: toGatewayAmount(totals.total + surcharge),
    // The order ID is the customer's own when they gave one. This payment's ID then travels in a field of its
    // own, so the sale can still be traced back from the gateway's report.
    orderid: refs.orderId || paymentId,
    order_description: config.content.headline || config.name,
    first_name: first, last_name: last,
    ipaddress: ip,
  };
  // A field the merchant switched off is not on the page, so anything posted for it is dropped.
  for (const f of ["email", "phone", "company"] as const) if (config.fields[f] !== "off") p[f] = body[f];
  if (refs.orderId) p[PAYMENT_ID_FIELD] = paymentId;
  if (refs.poNumber) p.ponumber = refs.poNumber;
  // Tax is always said, even when it is nothing: a card that reads Level II data needs the figure. Any negative
  // amount is how the gateway is told an order is exempt.
  p.tax = config.charge.type === "items" && config.charge.taxExempt ? "-1.00" : toGatewayAmount(totals.tax);
  if (totals.shipping) p.shipping = toGatewayAmount(totals.shipping);
  if (config.charge.type === "items" && config.charge.commodityCode) p.summary_commodity_code = config.charge.commodityCode;
  // What was bought, line by line, for cards that read Level III data.
  Object.assign(p, lineItemParams(lineItems(config.charge, totals)));
  if (surcharge) p.surcharge = toGatewayAmount(surcharge);
  // The gateway writes and sends the receipt itself, to the address on the sale.
  if (config.receipt.email && body.email) p.customer_receipt = "true";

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
      // Level III asks for the delivery ZIP under a name of its own.
      shipping_postal: a.zip,
    });
  }
  config.fields.custom.forEach((f, i) => {
    const v = body.custom[f.id];
    if (v === undefined || v === "") return;
    p[`merchant_defined_field_${i + 1}`] = typeof v === "boolean" ? (v ? "yes" : "no") : v;
  });

  // A wallet's card is never kept: the customer approved one payment with it.
  const storing = !body.wallet && ((config.customer.offerSave && body.saveCard) || recurs(config.charge));
  if (useSaved) {
    Object.assign(p, { customer_vault_id: config.customer.vaultId!, stored_credential_indicator: "used", initiated_by: "customer" });
  } else {
    p.payment_token = body.paymentToken!;
    if (storing) Object.assign(p, { stored_credential_indicator: "stored", initiated_by: "customer" });
    if (newVaultId) Object.assign(p, { customer_vault: "add_customer", customer_vault_id: newVaultId });
  }
  return p;
}

export function subscriptionParams(
  charge: Extract<CheckoutConfig["charge"], { type: "subscription" }>,
  config: CheckoutConfig, body: PayBody, transactionId: string, paymentId: string, now: Date,
): Record<string, string> {
  const [first, last] = splitName(body.name);
  const p: Record<string, string> = {
    recurring: "add_subscription",
    source_transaction_id: transactionId,
    plan_payments: String(charge.payments === 0 ? 0 : charge.payments - 1),
    plan_amount: toGatewayAmount(charge.amount),
    ...frequencyParams(charge.interval, now),
    start_date: gatewayDate(nextBillingDate(charge.interval, now)),
    orderid: references(config, body).orderId || paymentId,
    first_name: first, last_name: last,
  };
  if (config.fields.email !== "off") p.email = body.email;
  // Each later charge of the subscription is receipted the same way as the first.
  if (config.receipt.email && body.email) p.customer_receipt = "true";
  return p;
}

/**
  `surchargeApplies` answers whether a checkout can carry a surcharge at all: live, switched on, not a subscription,
  and enabled on the account. The routes own that answer, since they hold the cached account lookup.
*/
export async function handlePay(
  deps: Deps, checkoutId: string, raw: unknown, ip: string,
  surchargeApplies: (config: CheckoutConfig) => Promise<boolean>, now: Date = new Date(),
  /** Brings the stored checkout up to date before it is charged: its linked items take Product Manager's current prices. */
  current: (config: CheckoutConfig) => Promise<CheckoutConfig> = async (config) => config,
  /** Told when a payment has started a subscription on a checkout that names a portal, so its subscriber can be given a link. */
  onSubscribed?: (portalId: string, subscriptionId: string, paymentId: string, mode: CheckoutConfig["mode"]) => void,
): Promise<Result> {
  const { db, gateway } = deps;
  const row = db.getCheckout(checkoutId);
  if (!row) return { status: 404, body: { status: "error", message: "This checkout isn't available." } };
  const config = await current(row.config);

  const keys = deps.keysFor(config.mode);
  if (!keys) return { status: 503, body: { status: "error", message: "This checkout isn't able to take payments right now." } };

  const parsed = payBodySchema.safeParse(raw);
  if (!parsed.success) {
    return { status: 422, body: { status: "invalid", errors: parsed.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })) } };
  }
  const body = parsed.data;

  const existing = db.getPaymentByAttempt(body.attemptId);
  if (existing) return replay(db, checkoutId, existing, now);

  // Asked afresh, never from the page's cache: this is the card about to be charged.
  let vault: Awaited<ReturnType<typeof gateway.getVaultCustomer>> = null;
  if (body.useSavedCard && config.customer.vaultId) {
    try {
      vault = await gateway.getVaultCustomer(keys.securityKey, config.customer.vaultId);
    } catch (e) {
      // Not knowing is not the same as the card being gone. Nothing has been stored or sent, so the customer can
      // simply try again. The error's name only: its message could carry details of the request.
      console.error(`[pay] ${checkoutId} saved card lookup failed: ${e instanceof Error ? e.name : "unknown error"}`);
      return { status: 503, body: { status: "error", message: SAVED_CARD_UNREACHABLE } };
    }
  }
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

  // The checkout can be edited while a customer has it open. `expectedTotal` is the total their page showed, and
  // it is only compared here: the amount charged is always `totals`, worked out above from the stored checkout,
  // and no other total from the browser is read at all. On a difference nothing is quoted, stored or charged,
  // so the attempt is still free to pay once the page has been reloaded.
  if (body.expectedTotal !== totals.total) return { status: 409, body: { status: "checkout_changed", message: CHECKOUT_CHANGED } };

  // The surcharge is the server's own quote, on the amount it computed. A saved card is quoted on the vault's BIN,
  // whatever the browser sent. Where surcharging does not apply nothing is asked and the surcharge is zero.
  const surcharge = await surchargeApplies(config)
    ? await serverSurcharge(deps.surcharge, keys.v4Key, {
        amount: totals.total, bin: useSaved ? vault!.bin : body.bin, billing: body.billing,
      }, deps.surchargeLimitMs)
    : NO_SURCHARGE;
  // The customer is only ever charged the total they were shown. On a difference nothing is charged or stored,
  // so the page can show the new total and send this same attempt again once the customer confirms it.
  if (body.surcharge !== surcharge.amount) {
    return {
      status: 409,
      body: {
        status: "surcharge_changed", surcharge: surcharge.amount, percent: surcharge.amount ? surcharge.percent : null,
        total: totals.total + surcharge.amount, message: SURCHARGE_CHANGED,
      },
    };
  }

  const paymentId = newId("pay");
  const inserted = db.insertPayment({
    id: paymentId, checkoutId, attemptId: body.attemptId, amount: totals.total + surcharge.amount,
    cardBrand: useSaved ? vault!.brand : body.card?.brand ?? null,
    cardLast4: useSaved ? vault!.last4 : body.card?.last4 ?? null,
    totals, snapshot: receiptSnapshot(config, surcharge, body),
    surcharge: surcharge.amount, surchargeRequestId: surcharge.requestId,
  });
  if (!inserted) return replay(db, checkoutId, db.getPaymentByAttempt(body.attemptId)!, now);

  const newVaultId = !useSaved && !body.wallet && config.customer.offerSave && body.saveCard ? newId("cv") : null;
  let approvedTransactionId: string | null = null;
  try {
    const sale = await gateway.transact(keys.securityKey, saleParams(config, body, totals, paymentId, ip, useSaved, newVaultId, surcharge.amount));

    if (sale.status !== "approved") {
      const message = customerMessage(sale);
      console.error(`[pay] ${paymentId} ${sale.status} code=${sale.code} text=${sale.text}`);
      db.updatePayment(paymentId, { status: "failed", failureKind: sale.status, message, transactionId: sale.transactionId });
      return replay(db, checkoutId, db.getPayment(paymentId)!, now);
    }
    // Logged before anything else can fail, so an approved sale can always be traced to its payment.
    approvedTransactionId = sale.transactionId;
    console.log(`[pay] ${paymentId} approved transaction ${sale.transactionId ?? "(no id)"}`);
    if (surcharge.amount)
      console.log(`[pay] ${paymentId} surcharge ${surcharge.amount} cents (${surcharge.percent}%) eligibility request ${surcharge.requestId ?? "(no id)"}`);

    const patch: Parameters<typeof db.updatePayment>[1] = { status: "paid", transactionId: sale.transactionId };
    if (newVaultId) {
      patch.customerVaultId = newVaultId;
      console.log(`[pay] ${paymentId} saved card to vault ${newVaultId}`);
    }

    if (config.charge.type === "subscription" && recurs(config.charge)) {
      patch.nextBillingDate = nextBillingDate(config.charge.interval, now).toISOString().slice(0, 10);
      try {
        const sub = await gateway.transact(keys.securityKey,
          subscriptionParams(config.charge, config, body, sale.transactionId ?? "", paymentId, now));
        if (sub.status === "approved") {
          patch.subscriptionId = sub.subscriptionId;
          if (sub.subscriptionId && config.manage.portalId) onSubscribed?.(config.manage.portalId, sub.subscriptionId, paymentId, config.mode);
        }
        else patch.subscriptionError = sub.text || "Subscription setup failed";
      } catch (e) {
        patch.subscriptionError = e instanceof Error ? e.message : "Subscription setup failed";
      }
      if (patch.subscriptionError) console.error(`[pay] ${paymentId} subscription setup failed: ${patch.subscriptionError}`);
    }

    db.updatePayment(paymentId, patch);
    return replay(db, checkoutId, db.getPayment(paymentId)!, now);
  } catch (e) {
    // Whatever went wrong, the card may have been charged. The row must not stay pending, and this attempt must not be retried.
    const reason = e instanceof Error ? e.message : String(e);
    const what = e instanceof GatewayUnreachable ? "gateway unreachable" : "unexpected error";
    const vault = newVaultId ? ` (vault id ${newVaultId} was sent with this attempt)` : "";
    console.error(`[pay] ${paymentId} ${what}: ${reason}${vault}`);
    try {
      // An approved sale's transaction id stays on the row, so the charge can be found at the gateway.
      db.updatePayment(paymentId, {
        status: "unknown", message: UNKNOWN,
        ...(approvedTransactionId ? { transactionId: approvedTransactionId } : {}),
      });
    } catch (inner) {
      console.error(`[pay] ${paymentId} could not be marked unknown: ${inner instanceof Error ? inner.message : String(inner)}`);
    }
    return unknown();
  }
}
