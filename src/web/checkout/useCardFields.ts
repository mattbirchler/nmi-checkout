import { useCallback, useEffect, useRef, useState } from "react";
import type { PublicCheckout } from "../../shared/public";
import { themeVars } from "./theme";
import { collectStyle } from "./collectStyle";

declare global { interface Window { CollectJS?: any } }

const SRC = "https://secure.nmi.com/token/Collect.js";
// Collect.js prepares its Apple Pay and Google Pay requests on load and again on configure(), whether or not
// the page offers them, and logs a console error unless these three are present. No wallet button is drawn.
const WALLET_OPTIONS = { country: "US", currency: "USD", price: "0.00" };
type FieldName = "ccnumber" | "ccexp" | "cvv";
type Tokenized = { token: string; card: { brand: string; last4: string } };

function loadScript(key: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SRC;
    s.setAttribute("data-tokenization-key", key);
    s.setAttribute("data-variant", "inline");
    for (const [k, v] of Object.entries(WALLET_OPTIONS)) s.setAttribute(`data-${k}`, v);
    s.onload = () => resolve();
    s.onerror = () => { s.remove(); reject(new Error("Collect.js failed to load")); };
    document.head.appendChild(s);
  });
}

export function useCardFields(opts: { tokenizationKey: string; branding: PublicCheckout["branding"]; enabled: boolean }) {
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [valid, setValid] = useState<Record<FieldName, boolean | null>>({ ccnumber: null, ccexp: null, cvv: null });
  const [messages, setMessages] = useState<Record<string, string>>({});
  const [attempt, setAttempt] = useState(0);
  const configured = useRef(false);
  const available = useRef(false);
  const pending = useRef<{ resolve: (t: Tokenized) => void; reject: (e: Error) => void } | null>(null);

  useEffect(() => {
    if (!opts.enabled || configured.current) return;
    let cancelled = false;
    setStatus("loading");
    // Covers a script that never arrives and one that loads but never draws its fields. Clearing
    // `configured` lets "Try again" configure afresh, which is safe while there is nothing typed to lose.
    const giveUp = setTimeout(() => {
      if (cancelled || available.current) return;
      configured.current = false;
      setStatus("failed");
    }, 15_000);

    (window.CollectJS ? Promise.resolve() : loadScript(opts.tokenizationKey))
      .then(() => {
        if (cancelled || configured.current) return;
        configured.current = true;
        const style = collectStyle(themeVars(opts.branding));
        // iOS zooms the page when a focused input has text under 16px. The stylesheet makes the same change for the page's own inputs.
        if (CSS.supports("-webkit-touch-callout", "none")) style.customCss["font-size"] = "16px";
        window.CollectJS.configure({
          variant: "inline",
          styleSniffer: false,
          ...WALLET_OPTIONS,
          ...style,
          fields: {
            ccnumber: { selector: "#card-number", title: "Card number", placeholder: "1234 1234 1234 1234" },
            ccexp: { selector: "#card-exp", title: "Expiration date", placeholder: "MM / YY" },
            cvv: { display: "required", selector: "#card-cvv", title: "Security code", placeholder: "CVC" },
          },
          timeoutDuration: 15_000,
          fieldsAvailableCallback: () => {
            clearTimeout(giveUp);
            available.current = true;
            configured.current = true;
            if (!cancelled) setStatus("ready");
          },
          validationCallback: (field: FieldName, ok: boolean, message: string) => {
            setValid((v) => ({ ...v, [field]: ok }));
            setMessages((m) => ({ ...m, [field]: ok ? "" : message }));
            // Collect.js validates every field when tokenization starts and sends no token if one fails.
            // Its only other signal is the timeout, so answer now instead of leaving the customer waiting.
            if (!ok && pending.current) {
              pending.current.reject(new Error("Check your card details and try again."));
              pending.current = null;
            }
          },
          timeoutCallback: () => {
            pending.current?.reject(new Error("Check your card details and try again."));
            pending.current = null;
          },
          callback: (response: any) => {
            const number: string = response?.card?.number ?? "";
            if (response?.token) {
              pending.current?.resolve({ token: response.token, card: { brand: response.card?.type ?? "", last4: number.slice(-4) } });
            } else {
              pending.current?.reject(new Error("Check your card details and try again."));
            }
            pending.current = null;
          },
        });
      })
      .catch(() => { clearTimeout(giveUp); if (!cancelled) setStatus("failed"); });

    return () => { cancelled = true; clearTimeout(giveUp); };
  }, [opts.enabled, opts.tokenizationKey, attempt]);

  const tokenize = useCallback((): Promise<Tokenized> => {
    if (!window.CollectJS || !configured.current) return Promise.reject(new Error("Card fields are not ready. Reload the page and try again."));
    return new Promise((resolve, reject) => {
      pending.current = { resolve, reject };
      window.CollectJS.startPaymentRequest();
    });
  }, []);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return { status, valid, messages, tokenize, retry };
}
