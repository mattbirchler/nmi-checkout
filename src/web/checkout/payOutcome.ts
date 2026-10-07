import { isWebUrl, type FieldError } from "../../shared/config";

export const UNKNOWN_MESSAGE = "We couldn't confirm whether your payment went through. Please contact the merchant before trying again.";

/** What the page does with the server's answer to a payment. */
export type PayOutcome =
  /** `redirectUrl` is the merchant's own page to go to in place of the receipt, when they set one. */
  | { kind: "paid"; receiptUrl: string; redirectUrl?: string }
  /** Nothing was charged: the customer can fix things and pay again as a new attempt. */
  | { kind: "retry"; banner?: string; fieldErrors?: FieldError[]; newAttempt: true }
  /**
   * Nothing was charged: the server's surcharge differs from the one the page sent. The page shows the new
   * figures and the customer pays again on the same attempt. `surcharge` and `total` are in cents.
   */
  | { kind: "confirm"; surcharge: number; percent: number | null; total: number; banner: string }
  /**
   * Nothing was charged: the checkout was edited after this page loaded, so its total is not the one on screen.
   * The form is locked and the page offers a reload. The attempt id is kept: nothing was stored for it.
   */
  | { kind: "changed"; banner: string }
  /** The same attempt is still running on the server, or was turned away before it was read. The attempt id is kept. */
  | { kind: "wait"; banner: string }
  /** The charge may have gone through. The attempt id is kept and the form stays locked. */
  | { kind: "blocked"; banner: string };

export const TOTAL_CHANGED = "The total changed. Review it and confirm your payment.";
const TOO_MANY_ATTEMPTS = "Too many attempts. Wait a minute and try again.";
export const CHECKOUT_CHANGED = "This checkout has changed. Reload the page to see the latest details.";

const BLOCKED: PayOutcome = { kind: "blocked", banner: UNKNOWN_MESSAGE };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : undefined);
const isCents = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const isFieldError = (v: unknown): v is FieldError => isRecord(v) && typeof v.field === "string" && typeof v.message === "string";

/**
 * Decides from the parsed response body alone. Only an answer that plainly says nothing was charged
 * lets the customer pay again; anything unrecognised is treated as an unknown outcome, because it may
 * have arrived after the gateway took the money (a proxy's error page, say).
 */
export function payOutcome(response: unknown): PayOutcome {
  if (!isRecord(response)) return BLOCKED;
  switch (response.status) {
    case "paid": {
      const url = response.receiptUrl;
      // Only a receipt on this site: a path under /c/, never another origin.
      if (typeof url !== "string" || !url.startsWith("/c/")) return BLOCKED;
      // The merchant's success link is the one way off this site, and only as a web address. Anything else is dropped.
      const redirect = response.redirectUrl;
      return { kind: "paid", receiptUrl: url, ...(typeof redirect === "string" && isWebUrl(redirect) ? { redirectUrl: redirect } : {}) };
    }
    case "declined":
      return { kind: "retry", banner: text(response.message) ?? "Your card was declined.", newAttempt: true };
    case "error":
      // Too many attempts in a minute: the server read and stored nothing, so this same attempt can go again later.
      if (response.code === "rate_limited") return { kind: "wait", banner: text(response.message) ?? TOO_MANY_ATTEMPTS };
      return { kind: "retry", banner: text(response.message) ?? "Something went wrong. Please try again.", newAttempt: true };
    case "invalid": {
      const errors = response.errors;
      return Array.isArray(errors) && errors.every(isFieldError)
        ? { kind: "retry", fieldErrors: errors.map((e) => ({ field: e.field, message: e.message })), newAttempt: true }
        : BLOCKED;
    }
    case "surcharge_changed": {
      const { surcharge, percent, total } = response;
      // Figures the page cannot show are figures the customer cannot confirm.
      if (!isCents(surcharge) || !isCents(total) || total < 1 || surcharge >= total) return BLOCKED;
      if (percent !== null && !(typeof percent === "number" && Number.isFinite(percent) && percent >= 0)) return BLOCKED;
      return { kind: "confirm", surcharge, percent, total, banner: text(response.message) ?? TOTAL_CHANGED };
    }
    case "checkout_changed":
      return { kind: "changed", banner: text(response.message) ?? CHECKOUT_CHANGED };
    case "in_progress":
      return { kind: "wait", banner: text(response.message) ?? "This payment is already being processed." };
    case "unknown":
      return { kind: "blocked", banner: text(response.message) ?? UNKNOWN_MESSAGE };
    default:
      return BLOCKED;
  }
}
