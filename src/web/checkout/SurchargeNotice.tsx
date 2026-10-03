import { cardNote, type Quote } from "./surchargeState";

type Props = {
  /** The card number field is described by this element. */
  id: string;
  /** The surcharge on screen. */
  shown: Quote;
  /** A figure for this card is being looked up. */
  checking: boolean;
};

/**
 * The note by the card fields on a checkout that can surcharge. It speaks only about the card in hand (the
 * disclosure of what a credit card could be charged is in the summary), and keeps its line when it has nothing
 * to say, so the pay button below does not move.
 */
export function SurchargeNotice({ id, shown, checking }: Props) {
  const { state, text } = cardNote(shown, checking);
  return (
    <p className="surcharge-notice" id={id} data-state={state}>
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
