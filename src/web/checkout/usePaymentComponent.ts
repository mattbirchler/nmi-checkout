import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type Ref } from "react";
import type { NmiPaymentsRef, PaymentChangeEvent, PaymentWidgetProps } from "@nmipayments/nmi-pay-react";
import { lookupIsNewCard, type CardEdit, type CardLookup } from "./cardEdits";

export type { CardLookup } from "./cardEdits";

/** What a payment is made with: the component's token and, where it named one, the card behind it. */
export type Tokenized = { token: string; card?: { brand: string; last4: string; bin: string } };
/** A wallet payment the customer has approved in Apple Pay or Google Pay. */
export type WalletPayment = Tokenized;

const CHECK_CARD = "Check your card details and try again.";
const NOT_READY = "The secure card fields are still loading. Wait a moment and try again.";
const NO_CARD = "Enter your card details.";
/** How long the component may take to draw its fields before the page says they could not load. */
const LOAD_TIMEOUT = 15_000;

type Widget = ComponentType<PaymentWidgetProps & { ref?: Ref<NmiPaymentsRef> }>;
type Lookup = PaymentChangeEvent["lookupData"];

const text = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

/**
  The card a lookup names, as the page uses it. Only one with a BIN names a card. Any surcharge figure the
  lookup carries is left out on purpose: the page always asks its own server, which is the figure charged.
*/
export function cardFromLookup(lookup: Lookup): (CardLookup & { last4: string }) | null {
  const card = lookup?.card;
  const bin = text(card?.bin);
  if (!card || !bin) return null;
  const category = text(card.category);
  return {
    bin, type: text(card.type), category: category === "unknown" ? undefined : category,
    last4: (text(card.number) ?? "").replace(/\D/g, "").slice(-4),
  };
}

const tokenized = (token: string, lookup: Lookup): Tokenized => {
  const card = cardFromLookup(lookup);
  // The server takes a card only whole: a brand and the last four digits.
  return card?.type && /^\d{4}$/.test(card.last4) ? { token, card: { brand: card.type, last4: card.last4, bin: card.bin ?? "" } } : { token };
};

/**
  NMI's Payment Component for one checkout page: the card fields, and the wallet buttons when the checkout offers
  them. The component is fetched only where it is used (never in the builder's preview), holds one token for as
  long as it is mounted, and says with each change whether the card typed into it is whole. The page asks for
  the token when the customer pays. A token that has been sent to the gateway is spent, so after a payment that
  did not go through `reset` empties the fields and starts a new one.
*/
export function usePaymentComponent(opts: {
  enabled: boolean;
  /** Called when the card changes after it was last looked at: a different card, or no whole card any more. */
  onEdit?: (what: CardEdit) => void;
  /** Called when the customer has approved a payment in Apple Pay or Google Pay. */
  onWallet?: (payment: WalletPayment) => void;
}) {
  const [Component, setComponent] = useState<Widget | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [lookup, setLookup] = useState<CardLookup | null>(null);
  // Counts mounts. "Try again" mounts the component afresh.
  const [mount, setMount] = useState(0);
  const widget = useRef<NmiPaymentsRef>(null);
  /** The component's token, which it holds for as long as it is mounted, and the last lookup of the card typed into it. */
  const token = useRef("");
  const looked = useRef<Lookup>(undefined);
  const ready = useRef(false);
  const named = useRef<string | undefined>(undefined);
  const whole = useRef(false);
  const handlers = useRef(opts);
  handlers.current = opts;

  useEffect(() => {
    if (!opts.enabled) return;
    let current = true;
    setStatus("loading");
    token.current = "";
    looked.current = undefined;
    ready.current = false;
    whole.current = false;
    import("@nmipayments/nmi-pay-react").then(
      (m) => { if (current) setComponent(() => m.NmiPayments as Widget); },
      () => { if (current) setStatus("failed"); },
    );
    const timer = setTimeout(() => { if (current) setStatus((s) => (s === "loading" ? "failed" : s)); }, LOAD_TIMEOUT);
    return () => { current = false; clearTimeout(timer); };
  }, [opts.enabled, mount]);

  const onFieldsAvailable = useCallback(() => { ready.current = true; setStatus("ready"); }, []);

  const onChange = useCallback((event: PaymentChangeEvent) => {
    if (event.token) token.current = event.token;
    if (event.lookupData) looked.current = event.lookupData;
    const card = cardFromLookup(event.lookupData);
    const wasWhole = whole.current;
    // Whether the card is whole is said by the events the fields send as they are typed in. The one that brings
    // a lookup is sent when the lookup comes back and always says "not complete", whatever the fields hold, so
    // it is never taken as the card having become incomplete.
    whole.current = event.lookupData ? wasWhole || event.complete : event.complete;
    if (card) {
      const changed = lookupIsNewCard(named.current, card.bin);
      named.current = card.bin;
      setLookup((old) => (old && old.bin === card.bin && old.type === card.type && old.category === card.category ? old : card));
      if (changed) handlers.current.onEdit?.("edited");
    }
    // A whole card that is whole no longer has been typed over.
    if (wasWhole && !whole.current) handlers.current.onEdit?.("edited");
  }, []);

  const onExpressCheckout = useCallback((event: { token: string; lookupData?: Lookup }) => {
    if (event.token) handlers.current.onWallet?.(tokenized(event.token, event.lookupData));
  }, []);

  const tokenize = useCallback((): Promise<Tokenized> => {
    if (!ready.current) return Promise.reject(new Error(NOT_READY));
    // Nothing has been typed: the fields have had nothing to report.
    if (!token.current) return Promise.reject(new Error(NO_CARD));
    if (!whole.current) return Promise.reject(new Error(CHECK_CARD));
    return Promise.resolve(tokenized(token.current, looked.current));
  }, []);

  /** Empties the card fields and starts a new token. For after a payment the gateway turned down. */
  const reset = useCallback(() => {
    token.current = "";
    looked.current = undefined;
    whole.current = false;
    named.current = undefined;
    setLookup(null);
    handlers.current.onEdit?.("emptied");
    try { widget.current?.resetFields(); } catch { /* Nothing to reset: the next mount starts clean. */ }
  }, []);

  const retry = useCallback(() => { setComponent(null); setMount((n) => n + 1); }, []);

  const callbacks = useMemo(() => ({ onChange, onFieldsAvailable, onExpressCheckout }), [onChange, onFieldsAvailable, onExpressCheckout]);

  return {
    status, lookup, tokenize, reset, retry,
    /** The component and what it is given, for the payment section to draw. Null until it has been fetched. */
    Component, widget, callbacks, mount,
    // The server quotes every surcharge, so the component is never waited on for one.
    quoting: false, naming: false,
  };
}
export type PaymentComponent = ReturnType<typeof usePaymentComponent>;
