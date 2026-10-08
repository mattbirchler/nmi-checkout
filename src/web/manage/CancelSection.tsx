import { useState } from "react";
import type { PublicPortal } from "../../shared/portal";
import { sendAction } from "./api";
import { formatDay } from "./format";

type Active = Extract<PublicPortal, { state: "active" }>;

export function CancelSection({ portal, token, preview, onChange }: { portal: Active; token: string; preview?: boolean; onChange: (p: PublicPortal) => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const until = formatDay(portal.subscription.nextChargeDate);

  const cancel = async () => {
    if (preview) return;
    setBusy(true); setError(null);
    const r = await sendAction(token, "cancel");
    setBusy(false);
    if (r.ok) onChange(r.portal); else setError(r.error);
  };

  if (!asking) return <p className="manage-cancel"><button type="button" className="manage-quiet" onClick={() => setAsking(true)}>Cancel subscription</button></p>;
  return (
    <section className="manage-panel manage-confirm" role="group" aria-label="Cancel subscription">
      <p className="manage-strong">Cancel your subscription?</p>
      <p className="manage-detail">You won't be charged again.{until ? ` Your plan runs until ${until}.` : ""} This can't be undone.</p>
      {error && <p className="manage-error" role="alert">{error}</p>}
      <div className="manage-actions">
        <button type="button" className="manage-button manage-button-danger" disabled={busy} onClick={cancel}>{busy ? "Cancelling" : "Cancel subscription"}</button>
        <button type="button" className="manage-button" disabled={busy} onClick={() => { setAsking(false); setError(null); }}>Keep subscription</button>
      </div>
    </section>
  );
}
