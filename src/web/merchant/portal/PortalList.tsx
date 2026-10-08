import { useEffect, useState } from "react";
import { followLink, navigate } from "../../navigate";
import { merchantApi, type PortalSummary } from "../api";
import { describeEdited } from "../describe";
import { describeActions } from "./PortalPage";

/**
  The workspace's subscription portals, under its checkouts. A portal is not a checkout: nobody pays at it.
  It is the page a subscriber manages their subscription on, so it is listed apart.
*/
export function PortalList({ now, onSay }: { now: Date; onSay: (text: string) => void }) {
  // undefined: loading. null: the list could not be loaded.
  const [portals, setPortals] = useState<PortalSummary[] | null | undefined>(undefined);
  const [making, setMaking] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);

  useEffect(() => { merchantApi.listPortals().then(setPortals, () => setPortals(null)); }, []);

  async function create() {
    if (making) return;
    setMaking(true);
    try {
      const made = await merchantApi.createPortal({ name: "Subscription portal" });
      navigate(`/portal/${encodeURIComponent(made.id)}`);
    } catch {
      onSay("The portal could not be made. Try again.");
      setMaking(false);
    }
  }
  async function remove(portal: PortalSummary) {
    try {
      await merchantApi.deletePortal(portal.id);
      setPortals((current) => current?.filter((p) => p.id !== portal.id));
      onSay(`Deleted "${portal.config.name}"`);
    } catch {
      onSay("The portal could not be deleted. Try again.");
    }
    setAsking(null);
  }

  if (portals === undefined) return null;
  return (
    <section className="portals" aria-labelledby="portals-title">
      <div className="group-head">
        <div>
          <h2 className="group-title" id="portals-title">Subscription portals</h2>
          <p className="group-text">A page where your subscribers manage their own subscription. Each subscriber gets a private link.</p>
        </div>
        <button type="button" className="button" disabled={making} onClick={create}>New portal</button>
      </div>
      {portals === null ? <p className="note">Your portals could not be loaded. Reload the page to try again.</p>
        : portals.length === 0 ? <p className="note">No portals yet.</p>
        : (
          <ul className="portal-rows">
            {portals.map((p) => (
              <li className="portal-row" key={p.id}>
                <div className="portal-row-main">
                  <a className="portal-row-name" href={`/portal/${encodeURIComponent(p.id)}`} onClick={followLink}>{p.config.name}</a>
                  <p className="portal-row-text">{describeActions(p.config)}</p>
                </div>
                <span className="badge" data-mode={p.config.mode}>{p.config.mode === "live" ? "Live" : "Test"}</span>
                <span className="card-edited">{describeEdited(p.updatedAt, now)}</span>
                {asking === p.id ? (
                  <span className="portal-row-confirm" role="group" aria-label={`Delete ${p.config.name}`}>
                    <span className="portal-row-text">Its links will stop working.</span>
                    <button type="button" className="button button-small button-danger" onClick={() => remove(p)}>Delete</button>
                    <button type="button" className="button button-small" onClick={() => setAsking(null)}>Keep</button>
                  </span>
                ) : (
                  <button type="button" className="button button-small" aria-label={`Delete ${p.config.name}`} onClick={() => setAsking(p.id)}>Delete</button>
                )}
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}
