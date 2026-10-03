import type { FieldError } from "../../shared/config";

export const UNKNOWN_MESSAGE = "We couldn't confirm whether your payment went through. Please contact the merchant before trying again.";

/** What the page does with the server's answer to a payment. */
export type PayOutcome =
  | { kind: "paid"; receiptUrl: string }
  /** Nothing was charged: the customer can fix things and pay again as a new attempt. */
  | { kind: "retry"; banner?: string; fieldErrors?: FieldError[]; newAttempt: true }
  /** The same attempt is still running on the server. The attempt id is kept. */
  | { kind: "wait"; banner: string }
  /** The charge may have gone through. The attempt id is kept and the form stays locked. */
  | { kind: "blocked"; banner: string };

const BLOCKED: PayOutcome = { kind: "blocked", banner: UNKNOWN_MESSAGE };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : undefined);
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
      return typeof url === "string" && url.startsWith("/c/") ? { kind: "paid", receiptUrl: url } : BLOCKED;
    }
    case "declined":
      return { kind: "retry", banner: text(response.message) ?? "Your card was declined.", newAttempt: true };
    case "error":
      return { kind: "retry", banner: text(response.message) ?? "Something went wrong. Please try again.", newAttempt: true };
    case "invalid": {
      const errors = response.errors;
      return Array.isArray(errors) && errors.every(isFieldError)
        ? { kind: "retry", fieldErrors: errors.map((e) => ({ field: e.field, message: e.message })), newAttempt: true }
        : BLOCKED;
    }
    case "in_progress":
      return { kind: "wait", banner: text(response.message) ?? "This payment is already being processed." };
    case "unknown":
      return { kind: "blocked", banner: text(response.message) ?? UNKNOWN_MESSAGE };
    default:
      return BLOCKED;
  }
}
