import { useCallback, useEffect, useRef, useState } from "react";
import type { PublicCheckout } from "../../shared/public";
import { themeVars } from "./theme";
import { collectStyle } from "./collectStyle";
import type { CardSurcharge } from "./surchargeState";
import { lookupIsNewCard, numberReport, readLookup, reportIsEdit, type CardEdit, type CardLookup, type FieldReport } from "./cardEdits";

export type { CardLookup } from "./cardEdits";

declare global { interface Window { CollectJS?: any } }

const SRC = "https://secure.nmi.com/token/Collect.js";
// Collect.js prepares its Apple Pay and Google Pay requests on load and again on configure(), whether or not
// the page offers them, and logs a console error unless these three are present. No wallet button is drawn.
const WALLET_OPTIONS = { country: "US", currency: "USD", price: "0.00" };
/** How long Collect.js waits for a token before it calls timeoutCallback. */
const TOKEN_TIMEOUT = 15_000;
const CHECK_CARD = "Check your card details and try again.";
const NOT_READY = "The secure card fields are still loading. Wait a moment and try again.";
const TOO_SLOW = "We couldn't confirm your card details. Check your connection and try again.";
/** How long typed changes to the amount or the address settle before Collect.js is asked to quote again. */
const REQUOTE_DEBOUNCE = 300;
/** How long a new quote may take. After this the card is treated as carrying no surcharge. */
const REQUOTE_TIMEOUT = 4_000;
/** How long a complete card number may go without Collect.js naming its card before it is asked again. */
const LOOKUP_NUDGE_AFTER = 1_500;
/** How many times it is asked. */
const LOOKUP_NUDGES = 2;

type FieldName = "ccnumber" | "ccexp" | "cvv";
/** What Collect.js is told so it can quote a surcharge: the amount before any surcharge as "25.00", and where the customer is. */
export type SurchargeInputs = { price: string; state: string; zip: string };
/** `surcharge` is the block from the tokenization callback: the quote for the card and amount actually tokenized. */
type Tokenized = { token: string; card: { brand: string; last4: string; bin: string }; surcharge?: CardSurcharge };

const inputsKey = (s: SurchargeInputs) => `${s.price}|${s.state}|${s.zip}`;
const text = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
/** One tokenize() call waiting on Collect.js. */
type Pending = {
  id: number;
  startedAt: number;
  timer: ReturnType<typeof setTimeout>;
  resolve: (t: Tokenized) => void;
  reject: (e: Error) => void;
};

/** Hands the waiting call to `finish` exactly once. Later callbacks find nothing waiting. */
function settle(pending: { current: Pending | null }, finish: (p: Pending) => void) {
  const p = pending.current;
  if (!p) return;
  pending.current = null;
  clearTimeout(p.timer);
  finish(p);
}

function loadScript(key: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SRC;
    s.setAttribute("data-tokenization-key", key);
    s.setAttribute("data-variant", "inline");
    for (const [k, v] of Object.entries(WALLET_OPTIONS)) s.setAttribute(`data-${k}`, v);
    // A script that loads without defining CollectJS is removed, so "Try again" fetches it afresh.
    s.onload = () => {
      if (window.CollectJS) resolve();
      else { s.remove(); reject(new Error("Collect.js loaded without CollectJS")); }
    };
    s.onerror = () => { s.remove(); reject(new Error("Collect.js failed to load")); };
    document.head.appendChild(s);
  });
}

export function useCardFields(opts: {
  tokenizationKey: string; branding: PublicCheckout["branding"]; enabled: boolean;
  /** Set only where a surcharge can apply. Without it Collect.js is given no amount or address and quotes nothing. */
  surcharge?: SurchargeInputs;
  /**
    Called when the card fields change after they were last looked at: a field takes focus, a field's validity
    changes, a lookup names another card, or the number field is emptied. The page uses it to drop a click on
    the pay button that was waiting, so a payment never goes for a card the customer has since changed.
  */
  onEdit?: (what: CardEdit) => void;
}) {
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [valid, setValid] = useState<Record<FieldName, boolean | null>>({ ccnumber: null, ccexp: null, cvv: null });
  const [messages, setMessages] = useState<Record<string, string>>({});
  const [attempt, setAttempt] = useState(0);
  const configured = useRef(false);
  const available = useRef(false);
  const pending = useRef<Pending | null>(null);
  const calls = useRef(0);
  // Counts configure attempts. Callbacks from an attempt that "Try again" replaced do nothing.
  const runs = useRef(0);

  const edited = useRef(opts.onEdit);
  edited.current = opts.onEdit;
  /** Each field's last validation report, to tell a new one from the repeat Collect.js sends when a field is left. */
  const reports = useRef<Partial<Record<FieldName, FieldReport>>>({});
  /** The BIN of the card the last lookup named. */
  const named = useRef<string | undefined>(undefined);

  const [lookup, setLookup] = useState<CardLookup | null>(null);
  // True from the moment the amount or address changes until Collect.js answers with a quote for the new values.
  const [quoting, setQuoting] = useState(false);
  const wanted = useRef(opts.surcharge);
  wanted.current = opts.surcharge;
  /** The inputs Collect.js holds, as a key. Null until configure() has been given them. */
  const sent = useRef<string | null>(null);
  /** A card has been looked up, so Collect.js answers a change of inputs with a new lookup. */
  const cardSeen = useRef(false);
  /** Running while a new quote is awaited. */
  const requote = useRef<ReturnType<typeof setTimeout> | null>(null);
  const endRequote = () => { if (requote.current) clearTimeout(requote.current); requote.current = null; };
  /** Running while a complete number waits for Collect.js to name its card, and how often it has been asked again. */
  const nudge = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nudges = useRef(0);
  // True while a complete number has no card named for it yet and one is still expected.
  const [naming, setNaming] = useState(false);
  const endNudge = () => { if (nudge.current) clearTimeout(nudge.current); nudge.current = null; setNaming(false); };
  /**
    Collect.js saves the number and looks it up as two requests, and a lookup that overtakes its save comes back
    with nothing. Some lookups are answered late and name the card, but now and then every one comes back empty,
    and then nothing more happens until another card field is left. `updateSurchargeInputs` looks the card up
    again in place, but only when the inputs differ from the ones Collect.js holds, so the amount is sent written
    another way ("25.000" for "25.00": the same amount) and, the second time, the usual way again. At most
    LOOKUP_NUDGES times; one more wait and the card is given up on until the number changes. Only where a
    surcharge can apply: elsewhere the lookup is just the brand mark.
  */
  const awaitLookup = () => {
    if (nudge.current || cardSeen.current || nudges.current > LOOKUP_NUDGES || !wanted.current?.price) return;
    setNaming(true);
    nudge.current = setTimeout(() => {
      nudge.current = null;
      const inputs = wanted.current;
      if (cardSeen.current) return;
      if (!inputs?.price || nudges.current >= LOOKUP_NUDGES) {
        nudges.current = LOOKUP_NUDGES + 1;
        setNaming(false);
        return;
      }
      nudges.current += 1;
      try {
        const amount = nudges.current % 2 ? `${inputs.price}0` : inputs.price;
        window.CollectJS.updateSurchargeInputs({ amount, currency: "USD", state: inputs.state, zip: inputs.zip });
      } catch {
        setNaming(false);
        return;
      }
      awaitLookup();
    }, LOOKUP_NUDGE_AFTER);
  };
  /** The number is being typed over: asking about the old one stops, and the new one gets its own full count. */
  const cancelNudge = () => {
    nudges.current = 0;
    endNudge();
  };
  /** The number field is empty: there is no card, so no brand and nothing to quote. */
  const forgetCard = () => {
    cardSeen.current = false;
    named.current = undefined;
    cancelNudge();
    endRequote();
    setLookup(null);
    setQuoting(false);
    edited.current?.("emptied");
  };

  useEffect(() => {
    if (!opts.enabled || configured.current) return;
    let cancelled = false;
    const run = ++runs.current;
    const live = () => run === runs.current;
    available.current = false;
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
        const style = collectStyle(themeVars(opts.branding));
        // iOS zooms the page when a focused input has text under 16px. The stylesheet makes the same change for the page's own inputs.
        if (CSS.supports("-webkit-touch-callout", "none")) style.customCss["font-size"] = "16px";
        const inputs = wanted.current;
        window.CollectJS.configure({
          variant: "inline",
          styleSniffer: false,
          ...WALLET_OPTIONS,
          // The surcharge is quoted on the amount before it, for where the customer is.
          ...(inputs ? { price: inputs.price || WALLET_OPTIONS.price, state: inputs.state, zip: inputs.zip } : {}),
          ...style,
          fields: {
            ccnumber: { selector: "#card-number", title: "Card number", placeholder: "1234 1234 1234 1234" },
            ccexp: { selector: "#card-exp", title: "Expiration date", placeholder: "MM / YY" },
            cvv: { display: "required", selector: "#card-cvv", title: "Security code", placeholder: "CVC" },
          },
          timeoutDuration: TOKEN_TIMEOUT,
          fieldsAvailableCallback: () => {
            if (!live()) return;
            clearTimeout(giveUp);
            available.current = true;
            configured.current = true;
            if (!cancelled) setStatus("ready");
          },
          validationCallback: (field: FieldName, ok: boolean, message: string) => {
            if (!live()) return;
            setValid((v) => ({ ...v, [field]: ok }));
            setMessages((m) => ({ ...m, [field]: ok ? "" : message }));
            const change = reportIsEdit(reports.current[field], { ok, message });
            reports.current[field] = { ok, message };
            const number = field === "ccnumber" ? numberReport(ok, message) : null;
            // A complete number should be followed by a lookup that names the card.
            if (number === "complete") awaitLookup();
            else if (number === "empty") forgetCard();
            else if (number === "edited") cancelNudge();
            // forgetCard() has already said the field was emptied.
            if (change && number !== "empty") edited.current?.("edited");
            // Collect.js validates every field when tokenization starts and sends no token if one fails.
            // Its only other signal is the timeout, so answer now instead of leaving the customer waiting.
            if (!ok) settle(pending, (p) => p.reject(new Error(CHECK_CARD)));
          },
          timeoutCallback: () => {
            if (!live()) return;
            // Collect.js keeps its timer running after an early validation failure. A timeout that arrives
            // sooner than its own duration after the waiting call began belongs to an earlier call.
            const p = pending.current;
            if (!p || Date.now() - p.startedAt < TOKEN_TIMEOUT - 1_000) return;
            settle(pending, (waiting) => waiting.reject(new Error(CHECK_CARD)));
          },
          // Fires once the number is complete, again when the field is left, after tokenization and after
          // updateSurchargeInputs(). It carries the card's brand, and on an account enrolled for surcharging its
          // surcharge. A lookup that overtook the save of the number comes back with every field null, and answers
          // can arrive out of order, so a null one says nothing new: the card in hand stays until the field is empty.
          // A lookup with a type and no BIN draws the brand mark when there is no card in hand, and nothing more.
          lookUpCallback: (found: unknown) => {
            if (!live()) return;
            const read = readLookup(found);
            if (!read) return;
            if ("brand" in read) {
              setLookup((had) => had ?? { type: read.brand });
              return;
            }
            if (lookupIsNewCard(named.current, read.named.bin)) edited.current?.("edited");
            named.current = read.named.bin;
            cardSeen.current = true;
            nudges.current = 0;
            endNudge();
            setLookup(read.named);
            endRequote();
            // A change still waiting out its debounce keeps the quote marked as out of date.
            if (!wanted.current || sent.current === inputsKey(wanted.current)) setQuoting(false);
          },
          callback: (response: any) => {
            if (!live()) return;
            const number: string = response?.card?.number ?? "";
            settle(pending, (p) => {
              if (response?.token) {
                p.resolve({
                  token: response.token,
                  card: { brand: response.card?.type ?? "", last4: number.slice(-4), bin: text(response.card?.bin) ?? "" },
                  surcharge: response.card?.surcharge,
                });
              } else p.reject(new Error(CHECK_CARD));
            });
          },
        });
        if (inputs) sent.current = inputsKey(inputs);
        // Only once configure() has returned: if it throws, "Try again" must be able to run it again.
        configured.current = true;
      })
      .catch(() => {
        clearTimeout(giveUp);
        configured.current = false;
        if (!cancelled) setStatus("failed");
      });

    return () => { cancelled = true; clearTimeout(giveUp); };
  }, [opts.enabled, opts.tokenizationKey, attempt]);

  // The amount or the address changed after configure(). Collect.js re-quotes in place, so the typed card stays.
  const wantedKey = opts.surcharge ? inputsKey(opts.surcharge) : null;
  useEffect(() => {
    const inputs = wanted.current;
    if (!inputs || status !== "ready" || sent.current === null) return;
    // Nothing to quote on (a custom amount not yet valid), or back to what Collect.js already has.
    if (inputs.price === "" || wantedKey === sent.current) {
      if (!requote.current) setQuoting(false);
      return;
    }
    if (cardSeen.current) setQuoting(true);
    const timer = setTimeout(() => {
      sent.current = wantedKey;
      try {
        window.CollectJS.updateSurchargeInputs({ amount: inputs.price, currency: "USD", state: inputs.state, zip: inputs.zip });
      } catch {
        setQuoting(false);
        return;
      }
      if (!cardSeen.current) return;
      endRequote();
      // A surcharge check never holds up a sale: a quote that does not come is no surcharge.
      requote.current = setTimeout(() => {
        requote.current = null;
        setLookup((found) => found && { ...found, surcharge: undefined });
        setQuoting(false);
      }, REQUOTE_TIMEOUT);
    }, REQUOTE_DEBOUNCE);
    return () => clearTimeout(timer);
  }, [wantedKey, status]);
  useEffect(() => () => { endRequote(); endNudge(); }, []);

  // Collect.js looks a number up when it is complete and says nothing when it is cleared. It does relay the
  // field's blur with whether it is empty (and then reports "Field is empty" to validationCallback). Those two
  // are the only signals that the card is gone: no brand, and nothing to quote.
  // It says nothing while a field is typed in either, until what it holds becomes valid. It does relay the
  // field taking focus, which is the one sure sign that the customer has gone back to the card.
  useEffect(() => {
    const field = (e: Event) => (e.target as Element | null)?.id?.match(/^CollectJSInline(ccnumber|ccexp|cvv)$/)?.[1];
    const onBlur = (e: Event) => {
      const empty = (e as CustomEvent<{ empty?: boolean } | null>).detail?.empty === true;
      if (empty && field(e) === "ccnumber") forgetCard();
    };
    const onFocus = (e: Event) => {
      const which = field(e);
      if (!which) return;
      // The number may be about to change: a nudge for the one that was there would ask about the wrong card.
      if (which === "ccnumber") cancelNudge();
      edited.current?.("edited");
    };
    document.addEventListener("blur", onBlur, true);
    document.addEventListener("focus", onFocus, true);
    return () => {
      document.removeEventListener("blur", onBlur, true);
      document.removeEventListener("focus", onFocus, true);
    };
  }, []);

  const tokenize = useCallback((): Promise<Tokenized> => {
    // Without the iframes on the page Collect.js has nothing to tokenize and may never answer.
    if (!window.CollectJS || !available.current) return Promise.reject(new Error(NOT_READY));
    // A call that never settled gives way to this one.
    settle(pending, (p) => p.reject(new Error(CHECK_CARD)));
    const id = ++calls.current;
    return new Promise((resolve, reject) => {
      // Collect.js is expected to answer or time out. This makes sure the call ends even if it does neither.
      const timer = setTimeout(() => {
        if (pending.current?.id === id) settle(pending, (p) => p.reject(new Error(TOO_SLOW)));
      }, TOKEN_TIMEOUT + 1_500);
      pending.current = { id, startedAt: Date.now(), timer, resolve, reject };
      try {
        window.CollectJS.startPaymentRequest();
      } catch {
        if (pending.current?.id === id) settle(pending, (p) => p.reject(new Error(NOT_READY)));
      }
    });
  }, []);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return { status, valid, messages, tokenize, retry, lookup, quoting, naming };
}
