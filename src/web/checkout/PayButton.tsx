import { CHECKING } from "./surchargeState";

type Props = {
  state: "ready" | "processing" | "success";
  label: string;
  /** Keeps the button in its ready look but unusable (an outcome that must not be retried). */
  disabled?: boolean;
  /**
   * The surcharge for the card is being fetched, so the total is not final. The button says so and is busy, and
   * stays clickable: the form keeps the click and goes once the total is known.
   */
  checking?: boolean;
};

const SPINNER = (
  <svg className="pay-button-spinner" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
    <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.28" />
    <path d="M8 1.75A6.25 6.25 0 0 1 14.25 8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

const STATUS = { ready: "", processing: "Processing payment", success: "Payment successful" } as const;

export function PayButton({ state, label, disabled, checking }: Props) {
  const waiting = state === "ready" && checking && !disabled;
  return (
    <>
      <button
        type="submit" className="pay-button" data-action="pay" data-state={state} data-checking={waiting || undefined}
        disabled={disabled || state !== "ready"} aria-busy={state === "processing" || waiting || undefined}
      >
        {waiting && (
          <>
            {SPINNER}
            <span className="pay-button-label">{CHECKING}</span>
          </>
        )}
        {state === "ready" && !waiting && (
          <>
            <svg className="pay-button-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
              <rect x="3" y="7" width="10" height="7" rx="2" fill="currentColor" />
              <path d="M5.25 7V5.25a2.75 2.75 0 0 1 5.5 0V7" fill="none" stroke="currentColor" strokeWidth="1.5" />
            </svg>
            <span className="pay-button-label">{label}</span>
          </>
        )}
        {state === "processing" && (
          <>
            {SPINNER}
            <span className="pay-button-label">Processing</span>
          </>
        )}
        {/* The mark draws itself in, so for its first moments it is not there. The word is, from the first frame. */}
        {state === "success" && (
          <>
            <svg className="pay-button-check" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path d="M5 12.5 10 17.5 19.5 7" pathLength="1" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="pay-button-label">Paid</span>
          </>
        )}
      </button>
      {/* The check for a surcharge is not said here: the button names it, and the page's one live region says the result. */}
      <p className="visually-hidden" role="status">{STATUS[state]}</p>
    </>
  );
}
