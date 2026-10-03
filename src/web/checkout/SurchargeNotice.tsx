import { formatMoney } from "../../shared/amount";
import { surchargeHint, type Quote } from "./surchargeState";

type Props = {
  /** The card number field is described by this element. */
  id: string;
  /** The most a credit card could be surcharged, as "3.00". */
  displayPercent: string;
  /** The surcharge on screen. */
  shown: Quote;
  /** A figure for this card is being looked up. */
  checking: boolean;
};

/** What the card in hand is surcharged, in words. Before there is a card, what a card could be. */
function words({ displayPercent, shown, checking }: Omit<Props, "id">): { state: string; text: string } {
  if (checking) return { state: "checking", text: "Checking card fee" };
  if (shown.amount > 0) {
    const rate = shown.percent === null ? "a" : `a ${shown.percent.toFixed(2)}%`;
    return { state: "applied", text: `Includes ${rate} credit card surcharge of ${formatMoney(shown.amount)}.` };
  }
  return { state: shown.note === "not_credit" ? "none" : "advance", text: surchargeHint(shown, false, displayPercent) };
}

/**
 * The note by the card fields on a checkout that can surcharge. It always takes the room of its longest
 * sentence, so the pay button below does not move as the wording changes.
 */
export function SurchargeNotice(props: Props) {
  const { state, text } = words(props);
  return (
    <p className="surcharge-notice" id={props.id} data-state={state}>
      <span className="surcharge-notice-sizer" aria-hidden="true">{surchargeHint({ amount: 0, percent: null, note: "none" }, false, props.displayPercent)}</span>
      {/* Keyed, so each sentence fades in as a new one. */}
      <span className="surcharge-notice-text" key={state}>
        {state === "none" && (
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path d="M3.5 8.5 6.5 11.5 12.5 5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
        {text}
      </span>
    </p>
  );
}
