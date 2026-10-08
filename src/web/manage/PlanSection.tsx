import { useId, useState } from "react";
import type { Plan, PublicPortal } from "../../shared/portal";
import { sendAction } from "./api";
import { formatDay, planTitle, priceLine } from "./format";

type Active = Extract<PublicPortal, { state: "active" }>;

export function PlanSection({ portal, token, preview, onChange }: { portal: Active; token: string; preview?: boolean; onChange: (p: PublicPortal) => void }) {
  const { subscription } = portal;
  const others = portal.plans.filter((p) => p.id !== subscription.plan.id);
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ids = useId();
  const next = formatDay(subscription.nextChargeDate);

  const confirm = async () => {
    if (!chosen || preview) return;
    setBusy(true); setError(null);
    const r = await sendAction(token, "plan", { planId: chosen.id });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setOpen(false); setChosen(null); onChange(r.portal);
  };

  return (
    <section className="checkout-section manage-section" aria-labelledby={`${ids}-title`}>
      <h2 className="section-title" id={`${ids}-title`}>Your plan</h2>
      <div className="manage-row">
        <div>
          <p className="manage-strong">{planTitle(subscription.plan)}</p>
          <p className="manage-detail">{priceLine(subscription.plan)}</p>
          {next && <p className="manage-detail">Next payment {next}</p>}
        </div>
        {portal.actions.switchPlan && others.length > 0 && !open && (
          <button type="button" className="manage-button" onClick={() => setOpen(true)}>Change plan</button>
        )}
      </div>
      {open && (
        <div className="manage-panel">
          <div className="manage-choices" role="radiogroup" aria-label="Plans">
            {others.map((p) => (
              <label className="manage-choice" key={p.id} data-chosen={chosen?.id === p.id ? "" : undefined}>
                <input type="radio" name={`${ids}-plan`} checked={chosen?.id === p.id} onChange={() => { setChosen(p); setError(null); }} disabled={busy} />
                <span className="manage-strong">{planTitle(p)}</span>
                <span className="manage-detail">{priceLine(p)}</span>
              </label>
            ))}
          </div>
          {chosen && <p className="manage-note">{next ? `From ${next} you'll pay ${priceLine(chosen)}.` : `You'll pay ${priceLine(chosen)} from your next payment.`}</p>}
          {error && <p className="manage-error" role="alert">{error}</p>}
          <div className="manage-actions">
            <button type="button" className="manage-button manage-button-primary" disabled={!chosen || busy} onClick={confirm}>{busy ? "Changing plan" : "Confirm change"}</button>
            <button type="button" className="manage-button" disabled={busy} onClick={() => { setOpen(false); setChosen(null); setError(null); }}>Keep my plan</button>
          </div>
        </div>
      )}
    </section>
  );
}
