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
