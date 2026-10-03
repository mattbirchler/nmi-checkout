import type { CheckoutConfig } from "../shared/config";
import { AmountError, computeTotals, toGatewayAmount, type Totals } from "../shared/amount";
import { frequencyParams, gatewayDate, nextBillingDate } from "../shared/schedule";
import { payBodySchema, validateSubmission, type PayBody } from "../shared/submission";
import type { PayResponse } from "../shared/public";
import { customerMessage, GatewayUnreachable } from "./gateway";
import { newId, type PaymentRow, type ReceiptSnapshot } from "./db";
import type { Deps } from "./app";

const UNKNOWN = "We couldn't confirm whether your payment went through. Please contact the merchant before trying again.";
const IN_PROGRESS = "This payment is already being processed.";

type Result = { status: number; body: PayResponse };

function splitName(name: string): [string, string] {
  const parts = name.trim().split(/\s+/);
  return [parts[0] ?? "", parts.slice(1).join(" ")];
}

const unknown = (): Result => ({ status: 502, body: { status: "unknown", message: UNKNOWN } });
const inProgress = (): Result => ({ status: 409, body: { status: "in_progress", message: IN_PROGRESS } });

/** What the receipt needs from the configuration, taken when the payment is made. */
export function receiptSnapshot(config: CheckoutConfig): ReceiptSnapshot {
  return {
    headline: config.content.headline, thankYou: config.content.thankYou,
    branding: config.branding, mode: config.mode,
    interval: config.charge.type === "subscription" ? config.charge.interval : null,
  };
}

/** The response an earlier request with the same attempt id got, or would get. */
function replay(checkoutId: string, p: PaymentRow): Result {
  // An attempt id is only ever valid on the checkout it first paid. Say nothing about the other payment.
  if (p.checkoutId !== checkoutId) return inProgress();
  switch (p.status) {
    case "paid":
      return { status: 200, body: { status: "paid", paymentId: p.id, receiptUrl: `/c/${checkoutId}/success?payment=${p.id}` } };
    case "failed":
      return { status: 402, body: { status: p.failureKind ?? "declined", message: p.message ?? "Your card was declined." } };
    case "unknown":
      return unknown();
    case "pending":
      return inProgress();
  }
}

export function saleParams(
  config: CheckoutConfig, body: PayBody, totals: Totals, paymentId: string, ip: string, useSaved: boolean,
  newVaultId: string | null = null,
): Record<string, string> {
  const [first, last] = splitName(body.name);
  const p: Record<string, string> = {
    type: "sale",
    amount: toGatewayAmount(totals.total),
    orderid: paymentId,
    order_description: config.content.headline || config.name,
    first_name: first, last_name: last,
    ipaddress: ip,
  };
  // A field the merchant switched off is not on the page, so anything posted for it is dropped.
  for (const f of ["email", "phone", "company"] as const) if (config.fields[f] !== "off") p[f] = body[f];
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
    orderid: paymentId,
    first_name: first, last_name: last,
  };
  if (config.fields.email !== "off") p.email = body.email;
  return p;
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
    totals, snapshot: receiptSnapshot(config),
  });
  if (!inserted) return replay(checkoutId, db.getPaymentByAttempt(body.attemptId)!);

  const newVaultId = !useSaved && config.customer.offerSave && body.saveCard ? newId("cv") : null;
  let approvedTransactionId: string | null = null;
  try {
    const sale = await gateway.transact(keys.securityKey, saleParams(config, body, totals, paymentId, ip, useSaved, newVaultId));

    if (sale.status !== "approved") {
      const message = customerMessage(sale);
      console.error(`[pay] ${paymentId} ${sale.status} code=${sale.code} text=${sale.text}`);
      db.updatePayment(paymentId, { status: "failed", failureKind: sale.status, message, transactionId: sale.transactionId });
      return replay(checkoutId, db.getPayment(paymentId)!);
    }
    // Logged before anything else can fail, so an approved sale can always be traced to its payment.
    approvedTransactionId = sale.transactionId;
    console.log(`[pay] ${paymentId} approved transaction ${sale.transactionId ?? "(no id)"}`);

    const patch: Parameters<typeof db.updatePayment>[1] = { status: "paid", transactionId: sale.transactionId };
    if (newVaultId) {
      patch.customerVaultId = newVaultId;
      console.log(`[pay] ${paymentId} saved card to vault ${newVaultId}`);
    }

    if (config.charge.type === "subscription" && config.charge.payments !== 1) {
      patch.nextBillingDate = nextBillingDate(config.charge.interval, now).toISOString().slice(0, 10);
      try {
        const sub = await gateway.transact(keys.securityKey,
          subscriptionParams(config.charge, config, body, sale.transactionId ?? "", paymentId, now));
        if (sub.status === "approved") patch.subscriptionId = sub.subscriptionId;
        else patch.subscriptionError = sub.text || "Subscription setup failed";
      } catch (e) {
        patch.subscriptionError = e instanceof Error ? e.message : "Subscription setup failed";
      }
      if (patch.subscriptionError) console.error(`[pay] ${paymentId} subscription setup failed: ${patch.subscriptionError}`);
    }

    db.updatePayment(paymentId, patch);
    return replay(checkoutId, db.getPayment(paymentId)!);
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
