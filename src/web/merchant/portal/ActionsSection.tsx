import { describeEvery, type Plan } from "../../../shared/portal";
import { formatMoney } from "../../../shared/amount";
import { Toggle } from "../editor/controls";
import type { PortalEditor } from "./usePortalEditor";

/** `plans`: undefined while the account's plans load, null when they could not be read. */
export function ActionsSection({ editor, plans }: { editor: PortalEditor; plans: Plan[] | null | undefined }) {
  const config = editor.config!;
  const chosen = new Set(config.plans);
  const toggle = (id: string, on: boolean) => editor.update((draft) => {
    draft.plans = on ? [...draft.plans.filter((p) => p !== id), id] : draft.plans.filter((p) => p !== id);
  });
  return (
    <div className="ed-stack ed-switches">
      <Toggle label="Switch plans" value={config.actions.switchPlan}
        hint={config.actions.switchPlan && config.plans.length < 2 ? "Choose at least two plans below, or there is nothing to switch between." : "Subscribers can move between the plans you choose. The change starts from their next payment."}
        onChange={(on) => editor.update((d) => { d.actions.switchPlan = on; })} />
      {config.actions.switchPlan && (
        <div className="ed-plans" role="group" aria-label="Plans subscribers can switch between">
          {plans === undefined ? <p className="ed-hint">Loading your plans</p>
            : plans === null ? <p className="ed-hint">Your plans could not be loaded. Check this mode's API keys and try again.</p>
            : plans.length === 0 ? <p className="ed-hint">This account has no saved plans yet. Add them under Recurring in the gateway.</p>
            : plans.map((p) => (
              <label className="ed-plan" key={p.id}>
                <input type="checkbox" checked={chosen.has(p.id)} onChange={(e) => toggle(p.id, e.target.checked)} />
                <span className="ed-plan-name">{p.name || p.id}</span>
                <span className="ed-plan-price">{formatMoney(p.amount)} {describeEvery(p)}</span>
              </label>
            ))}
          {editor.errorFor("plans") && <p className="ed-error">{editor.errorFor("plans")}</p>}
        </div>
      )}
      <Toggle label="Update their card" value={config.actions.changeCard} hint="Subscribers can replace the card their payments are taken from."
        onChange={(on) => editor.update((d) => { d.actions.changeCard = on; })} />
      <Toggle label="See billing history" value={config.actions.history} hint="A list of their payments, with a receipt where there is one."
        onChange={(on) => editor.update((d) => { d.actions.history = on; })} />
      <Toggle label="Cancel" value={config.actions.cancel} hint="Cancelling stops future payments at once and can't be undone. They keep what they've paid for."
        onChange={(on) => editor.update((d) => { d.actions.cancel = on; })} />
    </div>
  );
}
