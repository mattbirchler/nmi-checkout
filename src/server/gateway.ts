import type { Product } from "../shared/products";
import type { Charge, Plan, Subscription } from "../shared/portal";
import { parseCharges, parsePlans, parseSubscriptions } from "./subscriptions";

const HOST = "https://secure.nmi.com";

export type GatewayResult = {
  status: "approved" | "declined" | "error";
  code: string;
  text: string;
  transactionId: string | null;
  customerVaultId: string | null;
  subscriptionId: string | null;
};
export type VaultCustomer = { brand: string | null; last4: string | null; exp: string | null; bin: string | null };
export class GatewayUnreachable extends Error {}

const toCents = (amount: unknown): number => {
  const n = Math.round(Number(amount) * 100);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
};
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** One entry of the gateway's product list as this app uses it, or null for one without a SKU or a name. */
export function toProduct(raw: unknown): Product | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const sku = str(r.product_sku);
  const name = str(r.product_description);
  if (!sku || !name) return null;
  const image = str(r.product_image_url);
  return {
    sku: sku.slice(0, 64), name: name.slice(0, 120),
    // A discount is taken off the price a customer sees. It can never take it below nothing.
    unitAmount: Math.max(0, toCents(r.product_cost) - toCents(r.product_discount_amount)),
    unitTax: toCents(r.product_tax_amount),
    currency: str(r.product_currency).toUpperCase() || "USD",
    imageUrl: image.startsWith("https://") ? image : null,
  };
}

function form(securityKey: string, params: Record<string, string>): URLSearchParams {
  const body = new URLSearchParams({ security_key: securityKey });
  for (const [k, v] of Object.entries(params)) if (v !== "") body.set(k, v);
  return body;
}

const xmlText = (xml: string, tag: string): string | null => {
  const m = xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`));
  return m && m[1] !== "" ? m[1]! : null;
};

export function createGateway(fetchImpl: typeof fetch = fetch) {
  async function post(path: string, body: URLSearchParams): Promise<string> {
    try {
      const res = await fetchImpl(`${HOST}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
        signal: AbortSignal.timeout(30_000),
      });
      return await res.text();
    } catch (e) {
      throw new GatewayUnreachable(e instanceof Error ? e.message : "request failed");
    }
  }

  /** A read of the Query API. An answer that is not the gateway's own XML, or is an error, is "could not ask". */
  async function query(securityKey: string, params: Record<string, string>): Promise<string> {
    const xml = await post("/api/query.php", form(securityKey, params));
    if (!xml.includes("<nm_response") || xmlText(xml, "error_response")) throw new GatewayUnreachable("the gateway could not answer");
    return xml;
  }

  return {
    async transact(securityKey: string, params: Record<string, string>): Promise<GatewayResult> {
      const text = await post("/api/transact.php", form(securityKey, params));
      const r = new URLSearchParams(text);
      const response = r.get("response");
      if (response !== "1" && response !== "2" && response !== "3")
        throw new GatewayUnreachable("unrecognized gateway response");
      return {
        status: response === "1" ? "approved" : response === "2" ? "declined" : "error",
        code: r.get("response_code") ?? "",
        text: r.get("responsetext") ?? "",
        transactionId: r.get("transactionid") || null,
        customerVaultId: r.get("customer_vault_id") || null,
        subscriptionId:
          r.get("subscription_id") ||
          (params.recurring === "add_subscription" ? r.get("transactionid") : null) ||
          null,
      };
    },

    /**
      Whether the gateway knows this security key. A query that reads nothing and charges nothing: it asks for a
      vault customer that does not exist. A known key gets an empty answer and a rejected one an error about
      the key. Throws GatewayUnreachable when the gateway could not be asked, or complained about anything
      else (being asked too often, say): that is no verdict on the key, and it must not pass for one.
    */
    async checkKey(securityKey: string): Promise<boolean> {
      const xml = await post("/api/query.php", form(securityKey, { report_type: "customer_vault", customer_vault_id: "key-check" }));
      if (!xml.includes("<nm_response>")) throw new GatewayUnreachable("unrecognized gateway response");
      const error = xmlText(xml, "error_response");
      if (!error) return true;
      if (/API key|Authentication/i.test(error)) return false;
      throw new GatewayUnreachable("the gateway could not check the key");
    },

    /**
      Every product in the account's Product Manager. Reads only. Throws GatewayUnreachable when the gateway
      could not be asked or did not answer with a list, the key being refused included: none of those is "no products".
    */
    async listProducts(securityKey: string): Promise<Product[]> {
      let body: unknown;
      try {
        const res = await fetchImpl(`${HOST}/api/v5/products`, {
          headers: { Authorization: securityKey, Accept: "application/json" },
          signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) throw new Error(`status ${res.status}`);
        body = await res.json();
      } catch (e) {
        throw new GatewayUnreachable(e instanceof Error ? e.message : "request failed");
      }
      const list = (body as { products?: unknown } | null)?.products;
      if (!Array.isArray(list)) throw new GatewayUnreachable("unrecognized gateway response");
      return list.map(toProduct).filter((p): p is Product => p !== null);
    },

    /**
      The vault record for a customer, or null when the gateway has no such customer. A gateway that cannot be
      reached throws GatewayUnreachable instead: "not there" and "could not ask" are different answers, and
      each caller decides what the second one means for it.
    */
    async getVaultCustomer(securityKey: string, vaultId: string): Promise<VaultCustomer | null> {
      const xml = await post("/api/query.php", form(securityKey, { report_type: "customer_vault", customer_vault_id: vaultId }));
      const number = xmlText(xml, "cc_number");
      if (!number) return null;
      return {
        brand: xmlText(xml, "cc_type")?.toLowerCase() ?? null,
        last4: number.slice(-4),
        exp: xmlText(xml, "cc_exp"),
        bin: xmlText(xml, "cc_bin"),
      };
    },

    /** One subscription, or null when the account has none by that ID (never made, finished, or cancelled). */
    async getSubscription(securityKey: string, id: string): Promise<Subscription | null> {
      return parseSubscriptions(await query(securityKey, { report_type: "recurring", subscription_id: id }))
        .find((s) => s.id === id) ?? null;
    },
    async listSubscriptions(securityKey: string): Promise<Subscription[]> {
      return parseSubscriptions(await query(securityKey, { report_type: "recurring" }));
    },
    /** The account's saved plans. */
    async listPlans(securityKey: string): Promise<Plan[]> {
      return parsePlans(await query(securityKey, { report_type: "recurring_plans" }));
    },
    /** The payments the gateway has taken for a subscription, approved and declined. */
    async listCharges(securityKey: string, id: string): Promise<Charge[]> {
      return parseCharges(await query(securityKey, { subscription_id: id }));
    },
  };
}
export type Gateway = ReturnType<typeof createGateway>;

const DECLINES: Record<string, string> = {
  "201": "Your card was declined. Try a different card or contact your bank.",
  "202": "Your card has insufficient funds. Try a different card.",
  "203": "This charge is over your card's limit. Try a different card.",
  "204": "Your card doesn't allow this type of purchase. Try a different card.",
  "220": "The card details don't look right. Check them and try again.",
  "221": "The card details don't look right. Check them and try again.",
  "222": "The card details don't look right. Check them and try again.",
  "223": "Your card has expired. Try a different card.",
  "224": "The expiration date is incorrect. Check it and try again.",
  "225": "The security code is incorrect. Check it and try again.",
  "240": "Your bank needs to approve this payment. Contact your bank, then try again.",
};

export function customerMessage(r: GatewayResult): string {
  if (r.status === "error") return "We couldn't process this payment. Please try again.";
  return DECLINES[r.code] ?? "Your card was declined. Try a different card or contact your bank.";
}
