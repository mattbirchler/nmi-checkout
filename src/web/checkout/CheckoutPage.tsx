import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type FormEvent, type ReactNode } from "react";
import type { PublicCheckout } from "../../shared/public";
import { computeTotals, formatMoney, parseAmountInput, toGatewayAmount, type Totals } from "../../shared/amount";
import { themeVars } from "./theme";
import { useGoogleFont } from "./useGoogleFont";
import { fieldErrors, initialValues, toPayBody, type FormValues } from "./formState";
import { fetchSurchargeQuote, submitPayment } from "./api";
import { payOutcome, TOTAL_CHANGED, type PayOutcome } from "./payOutcome";
import {
  NO_SURCHARGE, announcement, canPay, confirmDetail, gaveUp, initialSurcharge, quoteSource, reconcile, settleRequote, shownSurcharge, surchargeReducer,
  type SurchargeEvent,
} from "./surchargeState";
import { attemptStore, sessionAttemptStorage } from "./attemptStore";
import { useCardFields } from "./useCardFields";
import { useCountedAmount } from "./countUp";
import { PaymentSection } from "./PaymentSection";
import { PayButton } from "./PayButton";
import { Summary } from "./Summary";
import { AmountInput } from "./AmountInput";
import { ContactFields, hasContactFields } from "./ContactFields";
import { AddressFields } from "./AddressFields";
import { CustomFields } from "./CustomFields";
import { Consents } from "./Consents";
import { Checkbox } from "./Field";

/** "blocked" is an unknown outcome: paying again could charge twice, so the form stays locked. */
type Phase = "ready" | "processing" | "success" | "blocked";

const PER = { week: "per week", month: "per month", year: "per year" } as const;

/** What the notice above the pay button says. A `notice` asks for a second look and is not an error. */
type Banner = { text: string; detail?: string; notice?: true };

const FEE_UNCONFIRMED = "We couldn't confirm the card fee. Please try again.";
const CHECKOUT_CHANGED = "This checkout has changed. Reload the page to see the current total.";
/** How long the saved card's quote waits for typing in the address or the amount to settle. */
const QUOTE_DEBOUNCE = 300;
/** How long the surcharge must hold still before a screen reader is told about it. */
const ANNOUNCE_AFTER = 500;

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
  const { address1, city, state, zip } = values.billing;

  const card = useCardFields({
    tokenizationKey: checkout.tokenizationKey ?? "",
    branding,
    enabled: !preview && checkout.tokenizationKey !== null,
    surcharge: surchargeable ? { price: base === null ? "" : toGatewayAmount(base), state, zip: zip.trim() } : undefined,
  });

  const [feeState, setFeeState] = useState(initialSurcharge);
  const dispatchFee = useCallback((event: SurchargeEvent) => setFeeState((s) => surchargeReducer(s, event)), []);
  // Read after an await in onSubmit, where the render's own copy may be out of date.
  const feeNow = useRef(feeState);
  feeNow.current = feeState;
  // Without an amount there is nothing for a surcharge to be a share of, so none is shown.
  const fee = base === null ? NO_SURCHARGE : shownSurcharge(feeState);

  // A typed card: Collect.js looks the number up once it is complete, and again when the amount or address changes.
  // Its `surcharge` block is the figure when there is one. Without one the card's BIN says where the figure comes from.
  const source = useMemo(() => quoteSource(card.lookup), [card.lookup]);
  useEffect(() => {
    if (!surchargeable || preview || useSaved || source.from === "server") return;
    if (source.from === "nothing") dispatchFee({ type: "reset" });
    else if (source.from === "block" && card.quoting) dispatchFee({ type: "stale" });
    else dispatchFee({ type: "quoted", from: source.from === "block" ? "block" : "bin", card: source.card, quote: source.quote });
  }, [surchargeable, preview, useSaved, source, card.quoting, dispatchFee]);

  // The server's quote: for the saved card (from the card on file), and for a typed card that Collect.js gave no
  // surcharge block for (from its BIN). Asked again when the card, the amount or the address changes.
  const asking = !surchargeable || preview ? null : useSaved ? "saved" : source.from === "server" ? source.bin : null;
  const quoteFor = asking === null ? null : JSON.stringify([asking, base, address1.trim(), city.trim(), state, zip.trim()]);
  useEffect(() => {
    if (quoteFor === null) return;
    const [who, amount, street, town, region, postal] = JSON.parse(quoteFor) as [string, number | null, string, string, string, string];
    // The server quotes on a full address. Until there is one, and an amount, there is nothing to ask.
    if (amount === null || !street || !town || !region || !postal) { dispatchFee({ type: "reset" }); return; }
    dispatchFee({ type: "stale" });
    let current = true;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      fetchSurchargeQuote(
        checkout.id,
        {
          ...(who === "saved" ? { card: "saved" } : { card: "new", bin: who }),
          billing: { address1: street, city: town, state: region, zip: postal }, ...(charge.type === "custom" ? { customAmount: amount } : {}),
        },
        abort.signal,
      ).then((quote) => { if (current) dispatchFee({ type: "quoted", from: "bin", card: who, quote }); });
    }, QUOTE_DEBOUNCE);
    return () => { current = false; clearTimeout(timer); abort.abort(); };
  }, [quoteFor, checkout.id, charge.type, dispatchFee]);

  // One sentence for a screen reader once the surcharge has settled, not one per keystroke.
  const [spoken, setSpoken] = useState("");
  const lastSpoken = useRef(fee);
  useEffect(() => {
    if (feeState.pending || base === null) return;
    const timer = setTimeout(() => {
      const sentence = announcement(lastSpoken.current, fee, base);
      lastSpoken.current = fee;
      if (sentence) setSpoken(sentence);
    }, ANNOUNCE_AFTER);
    return () => clearTimeout(timer);
    // `fee` is a new object on every render: its parts are what matter.
  }, [feeState.pending, fee.amount, fee.note, base]);

  const change = useCallback((patch: Partial<FormValues>) => {
    setValues((v) => ({ ...v, ...patch }));
    // A server error stands until the customer edits that field (or, for an address, that address).
    const changed = Object.keys(patch).map((k) => (k === "amountText" ? "customAmount" : k));
    setServerErrors((prev) => {
      const kept = Object.entries(prev).filter(([field]) => !changed.some((k) => field === k || field.startsWith(`${k}.`)));
      return kept.length === Object.keys(prev).length ? prev : Object.fromEntries(kept);
    });
  }, []);

  const errors = { ...fieldErrors(values, checkout), ...serverErrors };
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

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    // Guards double clicks, and a total that is not final while a surcharge is being looked up.
    if (preview || submitting.current || phase !== "ready" || !canPay(feeState)) return;
    submitting.current = true;
    const unlock = () => { submitting.current = false; setPhase("ready"); };

    setBanner(null);
    if (Object.keys(fieldErrors(values, checkout)).length) {
      touchAll();
      focusInvalid.current = true;
      unlock();
      return;
    }

    setPhase("processing");
    let body: object;
    try {
      const tokenized = useSaved ? null : await card.tokenize();
      // The customer pays the surcharge on screen and no other. For a typed card the figure that came back with
      // the token is the freshest: if the screen shows a different one, it is shown first and nothing is sent.
      let surcharge = shownSurcharge(feeNow.current).amount;
      if (tokenized && (surchargeable || feeNow.current.server)) {
        let fresh: ReturnType<typeof reconcile> | ReturnType<typeof settleRequote> =
          reconcile(feeNow.current, { surcharge: tokenized.surcharge, bin: tokenized.card.bin });
        if (fresh.action === "requote") {
          // The card that was tokenized is not the card the figure on screen is for. Its own figure is fetched
          // now; the form passed validation, so the address and the amount are complete.
          const quote = await fetchSurchargeQuote(checkout.id, {
            card: "new", bin: fresh.bin,
            billing: { address1: address1.trim(), city: city.trim(), state, zip: zip.trim() },
            ...(charge.type === "custom" && base !== null ? { customAmount: base } : {}),
          });
          const settled = settleRequote(feeNow.current, fresh.bin, quote);
          if (settled.action === "send") setFeeState(settled.state);
          fresh = settled;
        }
        if (fresh.action === "confirm") {
          setFeeState(fresh.state);
          const { amount, percent } = shownSurcharge(fresh.state);
          setBanner({ text: TOTAL_CHANGED, detail: confirmDetail({ surcharge: amount, percent, total: (base ?? 0) + amount }), notice: true });
          unlock();
          return;
        }
        surcharge = fresh.surcharge;
      } else if (tokenized) {
        surcharge = 0;
      }
      body = toPayBody(values, checkout, { attemptId: attempts.get(), paymentToken: tokenized?.token, card: tokenized?.card, surcharge });
    } catch (err) {
      // Nothing has been sent to the server yet, so the same attempt can go again.
      setBanner({ text: err instanceof Error ? err.message : "Something went wrong. Please try again." });
      unlock();
      return;
    }

    const outcome: PayOutcome = payOutcome(await submitPayment(checkout.id, body));
    if (outcome.kind !== "confirm") dispatchFee({ type: "answered" });
    switch (outcome.kind) {
      case "confirm": {
        // Nothing was charged. The attempt id is kept: the same attempt goes again once the customer has seen the new total.
        if (base === null || outcome.total !== base + outcome.surcharge) {
          // The server is charging for something other than what this page shows, so the page cannot show its total.
          setBanner({ text: CHECKOUT_CHANGED });
          setPhase("blocked");
          return;
        }
        const next = surchargeReducer(feeNow.current, { type: "server", surcharge: outcome.surcharge, percent: outcome.percent });
        setFeeState(next);
        // The server's figure is on screen either way. After two changes in a row the page stops explaining them.
        setBanner(gaveUp(next) ? { text: FEE_UNCONFIRMED } : { text: outcome.banner, detail: confirmDetail(outcome), notice: true });
        break;
      }
      case "paid": {
        attempts.clear();
        setPhase("success");
        const { receiptUrl } = outcome;
        setTimeout(() => { location.assign(receiptUrl); }, 700);
        return;
      }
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
    : charge.type === "subscription" ? `Subscribe for ${formatMoney(shownTotal)} ${PER[charge.interval]}`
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
              <form id={formId} onSubmit={onSubmit} noValidate>
                {/* One switch locks every control while a payment is in flight or its outcome is unknown. */}
                <fieldset className="checkout-fields" disabled={locked}>
                  {hasContactFields(fields) && (
                    <Section slot="contact" title="Contact">
                      <ContactFields fields={fields} {...form} />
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
                      surcharge={surchargeable ? { shown: fee, checking: feeState.pending } : undefined}
                      {...form}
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

                  <div className="checkout-section checkout-pay" data-slot="pay" inert={preview}>
                    {banner && (
                      <div className="pay-banner" role="alert" tabIndex={-1} ref={bannerRef} data-tone={banner.notice ? "notice" : undefined}>
                        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                          <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
                          <path d="M8 4.75v3.75M8 11v.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                        </svg>
                        <p>
                          {banner.text}
                          {banner.detail && <span className="pay-banner-detail">{banner.detail}</span>}
                        </p>
                      </div>
                    )}
                    <PayButton
                      state={phase === "blocked" ? "ready" : phase}
                      label={payLabel}
                      disabled={phase === "blocked"}
                      checking={!canPay(feeState)}
                    />
                    {/* Says the surcharge and the new total once, after they settle. */}
                    <p className="visually-hidden" aria-live="polite">{spoken}</p>
                  </div>
                </fieldset>
              </form>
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
