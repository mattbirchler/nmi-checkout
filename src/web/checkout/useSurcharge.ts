import { stateCode } from "../../shared/states";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PublicCheckout } from "../../shared/public";
import { requestSurchargeQuote } from "./api";
import {
  NO_SURCHARGE, announcement, initialSurcharge, quoteSource, shownSurcharge, submitDecision, surchargeReducer,
  type CardSurcharge, type Quote, type SubmitDecision, type SurchargeEvent,
} from "./surchargeState";
import type { CardLookup } from "./cardEdits";

/** How long typing in the address or the amount settles before the server is asked for a quote. */
const QUOTE_DEBOUNCE = 300;
/** How long the surcharge must hold still before a screen reader is told about it. */
const ANNOUNCE_AFTER = 500;

type Options = {
  checkout: PublicCheckout;
  preview: boolean;
  /** The amount before any surcharge, in cents. Null while there is no valid amount. */
  base: number | null;
  billing: { address1: string; city: string; state: string; zip: string };
  /** The saved card is the one being paid with. */
  useSaved: boolean;
  /** What the payment component last said about the typed card, and whether it is quoting again. */
  lookup: CardLookup | null;
  quoting: boolean;
  /** The typed number is complete and the payment component has yet to say which card it is. */
  naming: boolean;
};

/**
 * The surcharge for the card in hand: where its figure comes from, what is on screen, and what is decided at
 * payment. The rules are in surchargeState.ts; this connects them to the payment component and to the server's quote.
 */
export function useSurcharge({ checkout, preview, base, billing, useSaved, lookup, quoting, naming }: Options) {
  const surchargeable = checkout.surcharge !== null;
  const customAmount = checkout.charge.type === "custom";
  const address1 = billing.address1.trim(), city = billing.city.trim(), state = stateCode(billing.state) ?? "", zip = billing.zip.trim();

  const [current, setCurrent] = useState(initialSurcharge);
  const dispatch = useCallback((event: SurchargeEvent) => setCurrent((s) => surchargeReducer(s, event)), []);
  // Read after an await at payment, where the render's own copy may be out of date.
  const now = useRef(current);
  now.current = current;
  // Without an amount there is nothing for a surcharge to be a share of, so none is shown.
  const shown = base === null ? NO_SURCHARGE : shownSurcharge(current);

  // A typed card: the payment component looks the number up once it is complete, and again when the amount or address changes.
  // Its `surcharge` block is the figure when there is one. Without one the card's BIN says where the figure comes from.
  const source = useMemo(() => quoteSource(lookup), [lookup]);
  useEffect(() => {
    if (!surchargeable || preview || useSaved || source.from === "server") return;
    if (source.from === "nothing") dispatch({ type: "reset" });
    else if (source.from === "block" && quoting) dispatch({ type: "stale", card: source.card });
    else dispatch({ type: "quoted", from: source.from === "block" ? "block" : "bin", card: source.card, quote: source.quote });
  }, [surchargeable, preview, useSaved, source, quoting, dispatch]);

  // The server's quote: for the saved card (from the card on file), and for a typed card that the payment component gave no
  // surcharge block for (from its BIN). Asked again when the card, the amount or the address changes.
  const asking = !surchargeable || preview ? null : useSaved ? "saved" : source.from === "server" ? source.bin : null;
  /** The card the server was last asked about. */
  const asked = useRef<string | null>(null);
  const quoteFor = asking === null ? null : JSON.stringify([asking, base, address1, city, state, zip]);
  // The server quotes on a full address. Until there is one, and an amount, there is nothing to ask.
  const askable = quoteFor !== null && base !== null && address1 !== "" && city !== "" && state !== "" && zip !== "";
  /** The question the latest answer was for. Until it is the one being asked, the figure on screen is not final. */
  const [answered, setAnswered] = useState<string | null>(null);
  useEffect(() => {
    if (quoteFor === null) return;
    const [who, amount, street, town, region, postal] = JSON.parse(quoteFor) as [string, number | null, string, string, string, string];
    if (!askable || amount === null) { dispatch({ type: "reset" }); return; }
    dispatch({ type: "stale", card: who });
    // A new card is asked about at once. The amount and the address are typed, so a change in those settles first.
    const wait = asked.current === who ? QUOTE_DEBOUNCE : 0;
    asked.current = who;
    let wanted = true;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      requestSurchargeQuote(
        checkout.id,
        {
          ...(who === "saved" ? { card: "saved" } : { card: "new", bin: who }),
          billing: { address1: street, city: town, state: region, zip: postal }, ...(customAmount ? { customAmount: amount } : {}),
        },
        abort.signal,
        // A quote that did not come in time releases the button at the amount without a surcharge. The server
        // checks again at payment and asks the customer to confirm if one applies after all.
      ).then((quote) => {
        if (!wanted) return;
        dispatch({ type: "quoted", from: "bin", card: who, quote: quote ?? NO_SURCHARGE });
        setAnswered(quoteFor);
      });
    }, wait);
    return () => { wanted = false; clearTimeout(timer); abort.abort(); };
  }, [quoteFor, askable, checkout.id, customAmount, dispatch]);

  // Not final: a quote is being fetched, is about to be (the question changed in this very render), or cannot be
  // asked for yet because the typed card has no name. In each case the pay button waits.
  const pending = current.pending
    || (askable && answered !== quoteFor)
    || (surchargeable && !preview && !useSaved && naming && base !== null);

  // One sentence for a screen reader once the surcharge has settled, not one per keystroke.
  const [spoken, setSpoken] = useState("");
  const lastSpoken = useRef(shown);
  useEffect(() => {
    if (pending || base === null) return;
    const timer = setTimeout(() => {
      const sentence = announcement(lastSpoken.current, shown, base);
      lastSpoken.current = shown;
      if (sentence) setSpoken(sentence);
    }, ANNOUNCE_AFTER);
    return () => clearTimeout(timer);
    // `shown` is a new object on every render: its parts are what matter.
  }, [pending, shown.amount, shown.note, base]);

  /**
    What to do with the card that was just tokenized. When it is not the card the figure on screen is for, its
    own quote is fetched first; the form passed validation, so the address and the amount are complete. The
    state the decision carries is on screen when this returns.
  */
  const atPayment = useCallback(async (tokenized: { surcharge?: CardSurcharge; bin?: string }): Promise<Exclude<SubmitDecision, { action: "requote" }>> => {
    let decision = submitDecision(now.current, tokenized);
    if (decision.action === "requote") {
      const fetched = await requestSurchargeQuote(checkout.id, {
        card: "new", bin: decision.bin, billing: { address1, city, state, zip },
        ...(customAmount && base !== null ? { customAmount: base } : {}),
      });
      decision = submitDecision(now.current, tokenized, fetched);
      if (decision.action === "requote") return { action: "block" };
    }
    if (decision.action !== "block") setCurrent(decision.state);
    return decision;
  }, [checkout.id, customAmount, base, address1, city, state, zip]);

  /** The server answered that it would charge a different surcharge for `card`. Returns the state now on screen. */
  const serverChanged = useCallback((answer: { surcharge: number; percent: number | null }, card: string | undefined) => {
    const next = surchargeReducer(now.current, { type: "server", ...answer, card });
    setCurrent(next);
    return next;
  }, []);

  return {
    /** A surcharge can apply to this checkout. */
    surchargeable,
    /** The surcharge on screen. */
    shown: shown as Quote,
    /** A figure is being fetched: what is on screen is not final and cannot be paid. */
    pending,
    /** Read after an await: a figure started being fetched while the card was tokenized. */
    pendingNow: () => now.current.pending,
    /** The server has named a figure for this payment. */
    serverNamed: current.server !== null,
    spoken, dispatch, atPayment, serverChanged,
  };
}
