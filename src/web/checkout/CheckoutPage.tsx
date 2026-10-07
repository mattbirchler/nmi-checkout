import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type FocusEvent, type FormEvent, type ReactNode } from "react";
import type { PublicCheckout } from "../../shared/public";
import { computeTotals, formatMoney, parseAmountInput, toGatewayAmount, type Totals } from "../../shared/amount";
import { themeVars } from "./theme";
import { useGoogleFont } from "./useGoogleFont";
import { fieldErrors, initialValues, toPayBody, type FormValues } from "./formState";
import { submitPayment } from "./api";
import { CHECKOUT_CHANGED, payOutcome, TOTAL_CHANGED, type PayOutcome } from "./payOutcome";
import { SURCHARGE_UNCONFIRMED, confirmNotice, gaveUp, includesSurcharge, queuedClick, seenAtClick, widestIncludesSurcharge } from "./surchargeState";
import { recurs } from "../../shared/schedule";
import type { CardEdit } from "./cardEdits";
import { useSurcharge } from "./useSurcharge";
import { attemptStore, sessionAttemptStorage } from "./attemptStore";
import { usePaymentComponent, type WalletPayment } from "./usePaymentComponent";
import { useCountedAmount } from "./countUp";
import { PaymentSection } from "./PaymentSection";
import { PayButton } from "./PayButton";
import { Summary } from "./Summary";
import { AmountInput } from "./AmountInput";
import { ContactFields, hasContactFields, hasOrderFields, OrderFields } from "./ContactFields";
import { AddressFields } from "./AddressFields";
import { CustomFields } from "./CustomFields";
import { Consents } from "./Consents";
import { Checkbox } from "./Field";

/** "blocked" is an unknown outcome: paying again could charge twice, so the form stays locked. */
type Phase = "ready" | "processing" | "success" | "blocked";

const PER = { week: "per week", month: "per month", year: "per year" } as const;

/**
  What the notice above the pay button says. A `notice` asks for a second look and is not an error. `confirm`
  is the notice that the total changed: its second line names the surcharge and the total, and is worded when it
  is drawn, from the same figures the pay button shows, so the two can never state different totals. `reload`
  adds a button that loads the page again, for a checkout that is no longer the one on screen.
*/
type Banner = { text: string; notice?: true; confirm?: true; reload?: true };
const WALLET_WAITING = "Your wallet payment is approved. Fill in the highlighted fields, then press Pay to finish.";
const confirmBanner = (text: string = TOTAL_CHANGED): Banner => ({ text, notice: true, confirm: true });

type Props = {
  checkout: PublicCheckout;
  /** Rendered inside the builder's preview pane: fills its container and leaves the document title alone. */
  preview?: boolean;
};

/** The total to charge, or null while a custom amount is missing or out of range. */
function totalsFor(charge: PublicCheckout["charge"], amountText: string): Totals | null {
  try {
    return computeTotals(charge, charge.type === "custom" ? parseAmountInput(amountText) ?? undefined : undefined);
  } catch {
    return null;
  }
}

/** A titled group of fields. */
function Section({ slot, title, optional, children }: { slot: string; title: string; optional?: boolean; children: ReactNode }) {
  const titleId = useId();
  return (
    <section className="checkout-section" data-slot={slot} role="group" aria-labelledby={titleId}>
      <h2 className="section-title" id={titleId}>
        {title}
        {optional && <span className="field-optional">Optional</span>}
      </h2>
      {children}
    </section>
  );
}

export function CheckoutPage({ checkout, preview = false }: Props) {
  const { branding, content, charge, fields } = checkout;

  useGoogleFont(branding.font);
  useEffect(() => {
    if (!preview) document.title = content.headline || "Checkout";
  }, [preview, content.headline]);

  const root = useRef<HTMLDivElement>(null);
  const bannerRef = useRef<HTMLDivElement>(null);
  const formId = useId();
  const bannerTextId = useId();
  const [values, setValues] = useState(() => initialValues(checkout));
  const [touched, setTouched] = useState<ReadonlySet<string>>(() => new Set());
  const [phase, setPhase] = useState<Phase>("ready");
  const [banner, setBanner] = useState<Banner | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  // Survives a reload, so paying again after one replays the same attempt on the server.
  const [attempts] = useState(() => attemptStore(checkout.id, preview ? null : sessionAttemptStorage()));
  // Set and read synchronously, so a second submit is refused before React has rendered the new phase.
  const submitting = useRef(false);
  // Set when the first field with an error should take focus once the form is usable again.
  const focusInvalid = useRef(false);

  const totals = totalsFor(charge, values.amountText);
  /** The amount before any surcharge, which is what a surcharge is quoted on. Null while there is no valid amount. */
  const base = totals?.total ?? null;
  const surchargeable = checkout.surcharge !== null;
  const useSaved = values.useSavedCard && checkout.savedCard !== null;
  const formRef = useRef<HTMLFormElement>(null);
  // A click on the pay button while the surcharge was being checked: the surcharge that was on screen then, in cents.
  const queued = useRef<number | null>(null);
  // What to do when the card fields change. Set below, once the surcharge it clears is in hand.
  const cardEdited = useRef<(what: CardEdit) => void>(() => {});

  // A payment approved in Apple Pay or Google Pay and not yet finished here. The ref is read by the submit it starts.
  const [wallet, setWallet] = useState<WalletPayment | null>(null);
  const walletNow = useRef<WalletPayment | null>(null);
  const holdWallet = (payment: WalletPayment | null) => { walletNow.current = payment; setWallet(payment); };

  const card = usePaymentComponent({
    enabled: !preview && checkout.tokenizationKey !== null,
    onEdit: (what) => cardEdited.current(what),
    // The customer has approved the payment in their wallet, which is their click on Pay.
    onWallet: (payment) => { holdWallet(payment); formRef.current?.requestSubmit(); },
  });

  const surcharge = useSurcharge({ checkout, preview, base, billing: values.billing, useSaved, lookup: card.lookup, quoting: card.quoting, naming: card.naming });
  const fee = surcharge.shown;

  cardEdited.current = (what) => {
    // The customer went back to the card, so a click that was waiting on the surcharge no longer stands: the
    // payment must not go by itself for a card that has changed since the click.
    queued.current = null;
    if (what !== "emptied") return;
    // No card at all: a surcharge the server named for the last one is about nothing now, and neither is the
    // notice that asked the customer to confirm it.
    surcharge.dispatch({ type: "cleared" });
    setBanner((b) => (b?.confirm ? null : b));
  };

  const change = useCallback((patch: Partial<FormValues>) => {
    setValues((v) => ({ ...v, ...patch }));
    // The customer went back to the form, so a click that was waiting on the surcharge no longer stands.
    queued.current = null;
    // A server error stands until the customer edits that field (or, for an address, that address).
    const changed = Object.keys(patch).map((k) => (k === "amountText" ? "customAmount" : k));
    setServerErrors((prev) => {
      const kept = Object.entries(prev).filter(([field]) => !changed.some((k) => field === k || field.startsWith(`${k}.`)));
      return kept.length === Object.keys(prev).length ? prev : Object.fromEntries(kept);
    });
  }, []);

  const paysByWallet = wallet !== null && !useSaved;
  const errors = { ...fieldErrors(values, checkout, paysByWallet), ...serverErrors };
  // Counts to a new total when a custom amount or the surcharge changes. Null while there is no valid amount.
  const payTotal = base === null ? null : base + fee.amount;
  const counted = useCountedAmount(payTotal);
  const shownTotal = payTotal === null ? null : counted ?? payTotal;
  const form = { values, onChange: change, errors, touched };
  const locked = phase !== "ready";

  // Every control carries its field path in data-field, so one handler on the root marks fields as touched.
  const touchOnBlur = (e: FocusEvent<HTMLElement>) => {
    const field = e.target.dataset.field;
    if (field) setTouched((t) => (t.has(field) ? t : new Set(t).add(field)));
  };

  const controls = () => Array.from(root.current?.querySelectorAll<HTMLElement>("[data-field]") ?? []);
  const touchAll = () => setTouched((t) => new Set([...t, ...controls().map((c) => c.dataset.field!)]));

  // Runs after every render: disabled controls cannot take focus, so this waits for the form to unlock.
  useEffect(() => {
    if (!focusInvalid.current || phase !== "ready") return;
    focusInvalid.current = false;
    controls().find((c) => errors[c.dataset.field!])?.focus();
  });

  useEffect(() => {
    if (banner) bannerRef.current?.focus();
  }, [banner]);

  // The surcharge has landed. A click that was waiting on it pays, when the total is the one that was clicked on.
  useEffect(() => {
    const shownAtClick = queued.current;
    if (surcharge.pending || shownAtClick === null) return;
    queued.current = null;
    if (phase !== "ready" || base === null) return;
    if (queuedClick(shownAtClick, fee) === "submit") formRef.current?.requestSubmit();
    else setBanner(confirmBanner());
    // Runs when the check ends. What it reads is current in that render.
  }, [surcharge.pending]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    // Guards double clicks.
    if (preview || submitting.current || phase !== "ready") return;
    const approved = useSaved ? null : walletNow.current;
    if (surcharge.pending) {
      // The total is not final. The click is kept and the form goes when the surcharge lands, unless a field needs fixing first.
      setBanner(null);
      if (Object.keys(fieldErrors(values, checkout, approved !== null)).length) {
        touchAll();
        focusInvalid.current = true;
      } else queued.current = fee.amount;
      return;
    }
    submitting.current = true;
    const unlock = () => { submitting.current = false; setPhase("ready"); };

    setBanner(null);
    if (Object.keys(fieldErrors(values, checkout, approved !== null)).length) {
      touchAll();
      focusInvalid.current = true;
      // The wallet has already said yes. The approval is kept, so the customer only has to finish the form.
      if (approved) setBanner({ text: WALLET_WAITING, notice: true });
      unlock();
      return;
    }

    setPhase("processing");
    let body: object;
    // The card the payment is for, as the server's answer about its surcharge will be remembered: its BIN, or the saved card.
    let paidWith: string | undefined = useSaved ? "saved" : undefined;
    try {
      const tokenized = useSaved ? null : approved ?? await card.tokenize();
      // The customer pays the surcharge on screen and no other. For a typed card the figure for the card that
      // was tokenized is the one that counts: if the screen shows a different one, it is shown first and nothing is sent.
      let amount = fee.amount;
      if (surcharge.pendingNow()) {
        // A new figure started being fetched while the card was tokenized. The click waits for it like any other.
        queued.current = fee.amount;
        unlock();
        return;
      }
      if (tokenized && (surcharge.surchargeable || surcharge.serverNamed)) {
        paidWith = tokenized.card?.bin || undefined;
        // The figure comes from the server, on the card's BIN. The payment component's own is never used.
        const decision = seenAtClick(await surcharge.atPayment({ bin: tokenized.card?.bin }), fee.amount);
        if (decision.action === "block") {
          setBanner({ text: SURCHARGE_UNCONFIRMED });
          unlock();
          return;
        }
        if (decision.action === "confirm") {
          // The figure for the tokenized card is on screen now, and the notice is worded from it.
          setBanner(confirmBanner());
          unlock();
          return;
        }
        amount = decision.surcharge;
      } else if (tokenized) {
        paidWith = tokenized.card?.bin || undefined;
        amount = 0;
      }
      body = toPayBody(values, checkout, {
        attemptId: attempts.get(), paymentToken: tokenized?.token, card: tokenized?.card, surcharge: amount, wallet: approved !== null,
      });
    } catch (err) {
      // Nothing has been sent to the server yet, so the same attempt can go again.
      setBanner({ text: err instanceof Error ? err.message : "Something went wrong. Please try again." });
      unlock();
      return;
    }

    const outcome: PayOutcome = payOutcome(await submitPayment(checkout.id, body));
    if (outcome.kind !== "confirm") surcharge.dispatch({ type: "answered" });
    switch (outcome.kind) {
      case "confirm": {
        // Nothing was charged. The attempt id is kept: the same attempt goes again once the customer has seen the new total.
        if (base === null || outcome.total !== base + outcome.surcharge) {
          // The server is charging for something other than what this page shows, so the page cannot show its total.
          setBanner({ text: CHECKOUT_CHANGED, reload: true });
          setPhase("blocked");
          return;
        }
        const next = surcharge.serverChanged(outcome, paidWith);
        // The server's figure is on screen either way. After two changes in a row the page stops explaining them.
        setBanner(gaveUp(next) ? { text: SURCHARGE_UNCONFIRMED } : confirmBanner(outcome.banner));
        break;
      }
      case "paid": {
        attempts.clear();
        setPhase("success");
        const next = outcome.redirectUrl ?? outcome.receiptUrl;
        setTimeout(() => { location.assign(next); }, 700);
        return;
      }
      case "changed":
        // Nothing was charged. What is on screen is out of date, so the form stays locked until the page is loaded again.
        setBanner({ text: outcome.banner, reload: true });
        setPhase("blocked");
        return;
      case "blocked":
        // The charge may have gone through. The attempt id is kept, here and across a reload, and the form stays locked.
        setBanner({ text: outcome.banner });
        setPhase("blocked");
        return;
      case "wait":
        setBanner({ text: outcome.banner });
        break;
      case "retry": {
        // A used token cannot be reused and a finished attempt cannot be retried, so start a new attempt.
        attempts.renew();
        // Only the gateway spends a token. A form the server sent back for fixing never reached it, so the card stays.
        if (!outcome.fieldErrors && !useSaved) {
          holdWallet(null);
          card.reset();
        }
        let message = outcome.banner;
        if (outcome.fieldErrors) {
          setServerErrors(Object.fromEntries(outcome.fieldErrors.map((x) => [x.field, x.message])));
          touchAll();
          focusInvalid.current = true;
          // An error with no field on screen (the card itself, say) would otherwise go unseen.
          const onScreen = new Set(controls().map((c) => c.dataset.field));
          const unseen = outcome.fieldErrors.find((x) => !onScreen.has(x.field));
          if (unseen) message ??= unseen.field === "payment" ? "Check your card details and try again." : unseen.message;
        }
        if (message) setBanner({ text: message });
        break;
      }
    }
    unlock();
  }

  const payLabel = shownTotal === null ? "Pay"
    // A subscription of one payment creates no schedule, so it is offered as the single payment it is.
    : charge.type === "subscription" && recurs(charge) ? `Subscribe for ${formatMoney(shownTotal)} ${PER[charge.interval]}`
    : `Pay ${formatMoney(shownTotal)}`;

  const billing = fields.billingAddress !== "off";
  const shipping = fields.shippingAddress !== "off";
  // A required shipping address copied from billing makes the billing fields required too.
  const billingRequired = fields.billingAddress === "required"
    || (billing && fields.shippingAddress === "required" && values.shippingSameAsBilling);

  return (
    <div
      ref={root}
      className="checkout"
      data-layout={branding.layout}
      data-theme={branding.theme}
      data-preview={preview || undefined}
      style={themeVars(branding) as CSSProperties}
      onBlur={touchOnBlur}
    >
      {checkout.mode === "test" && <div className="test-ribbon">Test mode</div>}

      <div className="checkout-frame">
        <aside className="checkout-summary">
          <div className="checkout-summary-inner">
            {(branding.logo || content.headline) && (
              <header className="checkout-identity">
                {branding.logo && <img className="checkout-logo" src={branding.logo} alt="" />}
                {content.headline && <h1 className="checkout-headline">{content.headline}</h1>}
              </header>
            )}
            {content.description && <p className="checkout-description">{content.description}</p>}
            <Summary
              checkout={checkout}
              totals={totals}
              shownTotal={shownTotal}
              // A surcharge the server named is shown even where the page did not expect one.
              surcharge={surchargeable || fee.amount > 0 ? fee : undefined}
              checking={surcharge.pending}
              customAmountSlot={charge.type === "custom" && checkout.tokenizationKey !== null
                ? <AmountInput charge={charge} formId={formId} disabled={locked} {...form} />
                : undefined}
            />
          </div>
        </aside>

        <main className="checkout-form">
          <div className="checkout-form-inner">
            {checkout.tokenizationKey === null ? (
              <p className="checkout-closed">This checkout isn't able to take payments right now.</p>
            ) : (
              <form id={formId} ref={formRef} onSubmit={onSubmit} noValidate>
                {/* One switch locks every control while a payment is in flight or its outcome is unknown. */}
                <fieldset className="checkout-fields" disabled={locked}>
                  {hasContactFields(fields) && (
                    <Section slot="contact" title="Contact">
                      <ContactFields fields={fields} {...form} />
                    </Section>
                  )}

                  {hasOrderFields(fields) && (
                    <Section slot="order-details" title="Order details">
                      <OrderFields fields={fields} {...form} />
                    </Section>
                  )}

                  {billing && (
                    <Section slot="billing-address" title="Billing address" optional={!billingRequired}>
                      <AddressFields kind="billing" required={billingRequired} {...form} />
                    </Section>
                  )}

                  {shipping && (
                    <Section slot="shipping-address" title="Shipping address" optional={fields.shippingAddress === "optional"}>
                      {billing && (
                        <Checkbox
                          label="Same as billing address" name="shippingSameAsBilling"
                          checked={values.shippingSameAsBilling}
                          onChange={(checked) => change({ shippingSameAsBilling: checked })}
                        />
                      )}
                      {!(billing && values.shippingSameAsBilling) && (
                        <AddressFields kind="shipping" required={fields.shippingAddress === "required"} {...form} />
                      )}
                    </Section>
                  )}

                  {fields.custom.length > 0 && (
                    <Section slot="custom-fields" title="Additional information">
                      <CustomFields fields={fields.custom} {...form} />
                    </Section>
                  )}

                  <Section slot="payment" title="Payment">
                    <PaymentSection
                      checkout={checkout} card={card} preview={preview} locked={locked}
                      amount={toGatewayAmount(base ?? 0)} wallet={paysByWallet ? wallet : null} onDropWallet={() => holdWallet(null)} {...form}
                    />
                  </Section>

                  {content.blocks.length > 0 && (
                    <section className="checkout-section checkout-blocks" data-slot="blocks">
                      {content.blocks.map((b) => <p key={b.id}>{b.text}</p>)}
                    </section>
                  )}

                  {content.consents.length > 0 && (
                    <section className="checkout-section" data-slot="consents">
                      <Consents consents={content.consents} {...form} />
                    </section>
                  )}
                </fieldset>

                {/* Outside the fieldset, so the banner's Reload button still works while the fields are locked. */}
                <div className="checkout-section checkout-pay" data-slot="pay" inert={preview}>
                  {/*
                    Focus is what tells a screen reader about the notice: it is moved here, and the notice is named
                    by its own words. It is not also a live region, which would have it read twice. Keyed by its
                    sentence, so a new notice is a new element and is read even when the last one still had focus.
                  */}
                  {banner && (
                    <div
                      className="pay-banner" key={banner.text} role="group" aria-labelledby={bannerTextId}
                      tabIndex={-1} ref={bannerRef} data-tone={banner.notice ? "notice" : undefined}
                    >
                      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                        <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
                        <path d="M8 4.75v3.75M8 11v.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                      </svg>
                      <p>
                        <span id={bannerTextId}>
                          {banner.text}{" "}
                          {banner.confirm && base !== null && (
                            <span className="pay-banner-detail">{confirmNotice(fee, base, surcharge.serverNamed)}</span>
                          )}
                        </span>
                        {banner.reload && (
                          <button type="button" className="text-button pay-banner-action" onClick={() => location.reload()}>Reload</button>
                        )}
                      </p>
                    </div>
                  )}
                  {/*
                    The surcharge once more, right above the button, for the layouts where the summary is not beside
                    it (a phone, and the stacked layouts): by the time the button is on screen the summary may not be.
                    Its line is there from the start, sized by an unseen copy, so nothing moves when it is filled.
                  */}
                  {(surchargeable || fee.amount > 0) && (
                    <p className="pay-surcharge" data-slot="pay-surcharge" data-checking={surcharge.pending || undefined}>
                      <span className="pay-surcharge-sizer" aria-hidden="true">{base === null ? "" : widestIncludesSurcharge(base)}</span>
                      {fee.amount > 0 && <span>{includesSurcharge(fee)}</span>}
                    </p>
                  )}
                  <PayButton
                    state={phase === "blocked" ? "ready" : phase}
                    label={payLabel}
                    disabled={phase === "blocked"}
                    checking={surcharge.pending}
                  />
                  {/* Says the surcharge and the new total once, after they settle. */}
                  <p className="visually-hidden" aria-live="polite">{surcharge.spoken}</p>
                </div>
              </form>
            )}
            {checkout.cancelUrl && phase !== "success" && (
              <p className="checkout-cancel" data-slot="cancel">
                {/* In the builder's preview the link is only shown: following it would take the merchant out of the builder. */}
                <a href={checkout.cancelUrl} rel="noopener noreferrer" onClick={preview ? (e) => e.preventDefault() : undefined}>Cancel and go back</a>
              </p>
            )}

            <footer className="checkout-footer">
              {content.links.length > 0 && (
                <nav className="checkout-links" aria-label="Policies">
                  {content.links.map((l) => (
                    <a key={l.url + l.label} href={l.url} target="_blank" rel="noopener noreferrer">{l.label}</a>
                  ))}
                </nav>
              )}
              <p className="checkout-powered">Powered by <strong>NMI</strong></p>
            </footer>
          </div>
        </main>
      </div>
    </div>
  );
}
