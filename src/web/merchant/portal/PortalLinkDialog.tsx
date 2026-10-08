import { useEffect, useId, useRef, useState } from "react";
import type { Subscription } from "../../../shared/portal";
import { planTitle, priceLine } from "../../manage/format";
import { merchantApi, type Mode } from "../api";
import { CopyButton } from "../dev/CodeBlock";
import { Dialog } from "../Dialog";
import { TextField } from "../editor/controls";

const SHOWN = 20;

type Props = { open: boolean; portalId: string; portalName: string; mode: Mode; onClose: () => void };

/**
  "Get link" for a portal. A checkout has one link for everyone. A portal has one per subscriber, so this asks
  which subscription and makes that subscriber's link. The link is shown here once and not kept.
*/
export function PortalLinkDialog({ open, portalId, portalName, mode, onClose }: Props) {
  // undefined: loading. null: the account's subscriptions could not be read. "shared": a lent account, which lists none.
  const [subscriptions, setSubscriptions] = useState<Subscription[] | "shared" | null | undefined>(undefined);
  const [id, setId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [link, setLink] = useState<string | null>(null);
  const linkBox = useRef<HTMLSpanElement>(null);
  const ids = useId();
  const live = mode === "live";

  useEffect(() => {
    if (!open) return;
    let current = true;
    setSubscriptions(undefined); setId(""); setError(undefined); setLink(null);
    merchantApi.listSubscriptions(mode).then(
      (r) => { if (current) setSubscriptions(r.available ? r.subscriptions : r.shared ? "shared" : null); },
      () => { if (current) setSubscriptions(null); },
    );
    return () => { current = false; };
  }, [open, mode]);

  async function make(event: React.FormEvent) {
    event.preventDefault();
    if (!id.trim() || busy) return;
    setBusy(true); setError(undefined);
    const r = await merchantApi.createLink(portalId, { subscriptionId: id.trim() }).catch(() => ({ ok: false as const, error: "The link could not be made. Check your connection and try again." }));
    setBusy(false);
    if (r.ok) setLink(r.link.url); else setError(r.error);
  }

  return (
    <Dialog open={open} onClose={onClose} className="share" contentKey={link ? "link" : "ask"} labelledBy={`${ids}-title`}>
      {live ? <p className="live-banner"><span className="live-dot" aria-hidden="true" />Live: real subscriptions</p> : null}
      <header className="share-head">
        <div className="share-heading">
          <h2 className="modal-title" id={`${ids}-title`}>{link ? "This subscriber's link" : "Get a subscriber's link"}</h2>
          <p className="share-name">{portalName}</p>
        </div>
        <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
        </button>
      </header>

      {link ? (
        <div className="portal-link">
          <p className="share-url"><span className="visually-hidden">Link: </span><span className="share-url-text" ref={linkBox}>{link}</span></p>
          <div className="portal-link-actions">
            <CopyButton text={link} label="Copy link" className="button button-primary" fallback={() => linkBox.current} />
            <a className="button" href={link} target="_blank" rel="noopener">Open portal</a>
            <button type="button" className="button" onClick={() => { setLink(null); setId(""); }}>Make another</button>
          </div>
          <p className="share-note">Anyone with this link can manage this subscription. It is shown once, so copy it now.</p>
        </div>
      ) : (
        <form className="portal-link" onSubmit={make}>
          <p className="share-note">Each subscriber has their own link. Enter the subscription it is for.</p>
          <TextField label="Subscription ID" value={id} onChange={(v) => { setId(v); setError(undefined); }} error={error} hint="From your gateway account, under Recurring." maxLength={40} />
          {subscriptions === undefined ? <p className="share-note" role="status">Loading this account's subscriptions</p>
            : subscriptions === "shared" ? <p className="share-note">This demo shares one test account, so only a subscription started on one of your own checkouts can be given a link here.</p>
            : subscriptions === null ? <p className="share-note">This account's subscriptions could not be loaded. You can still enter an ID.</p>
            : subscriptions.length === 0 ? <p className="share-note">This account has no subscriptions yet. Pay a subscription checkout to make one.</p>
            : (
              <div className="portal-subs" role="group" aria-label="Subscriptions in this account">
                <p className="portal-subs-title">Or pick one from this account</p>
                <ul className="portal-subs-list">
                  {subscriptions.slice(-SHOWN).reverse().map((s) => (
                    <li key={s.id}>
                      <button type="button" className="portal-sub" aria-pressed={id === s.id} onClick={() => { setId(s.id); setError(undefined); }}>
                        <span className="portal-sub-plan">{planTitle(s.plan)}, {priceLine(s.plan)}</span>
                        <span className="portal-sub-who">{s.email ?? "No email"} · {s.id}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          <div className="modal-actions">
            <button type="submit" className="button button-primary" disabled={!id.trim() || busy}>{busy ? "Getting link" : "Get link"}</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
