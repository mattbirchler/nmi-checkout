import { useState } from "react";
import { merchantApi, type Account } from "../api";
import { Dialog } from "../Dialog";
import { KeysCard, KeysHelp } from "./KeysPanel";

const CloseIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

/** The same two cards as the first visit, for changing keys afterwards. A hosted workspace can also be removed whole. */
export function KeysDialog({ open, account, onClose }: { open: boolean; account: Account; onClose: () => void }) {
  const [leaving, setLeaving] = useState<"no" | "asking" | "busy" | "failed">("no");

  async function removeWorkspace() {
    setLeaving("busy");
    try {
      await merchantApi.removeWorkspace();
      // Everything on the page belonged to the workspace. Loading afresh starts the next visit as a first one.
      location.assign("/");
    } catch {
      setLeaving("failed");
    }
  }

  return (
    <Dialog open={open} onClose={() => { setLeaving("no"); onClose(); }} labelledBy="keys-dialog-title" describedBy="keys-dialog-text" className="keys-dialog">
      <header className="keys-dialog-head">
        <div>
          <h2 className="modal-title" id="keys-dialog-title">API keys</h2>
          <p className="modal-text" id="keys-dialog-text">
            {account.hosted && account.env?.test
              ? "You are on a shared test account, so everything already works. Add your own keys to take payments through your own gateway account."
              : "The gateway accounts your checkouts take payments through."}
          </p>
        </div>
        <form method="dialog"><button className="icon-button" aria-label="Close"><CloseIcon /></button></form>
      </header>

      <div className="keys-stack">
        <KeysCard mode="test" account={account} />
        <KeysCard mode="live" account={account} />
      </div>
      <KeysHelp />

      {account.hosted ? (
        <footer className="keys-leave">
          {leaving === "no" ? (
            <>
              <p>Your workspace lives in this browser. Another browser, or this one after its cookies are cleared, starts a new one.</p>
              <button type="button" className="keys-remove" onClick={() => setLeaving("asking")}>Delete this workspace</button>
            </>
          ) : (
            <div className="keys-confirm" role="alertdialog" aria-labelledby="keys-leave-text">
              <p id="keys-leave-text">
                Delete this workspace? Your keys and every checkout you made are removed from this site, and their links stop working. This cannot be undone.
              </p>
              {leaving === "failed" ? <p className="keys-problem" role="alert">The workspace could not be deleted. Try again.</p> : null}
              <div className="keys-actions">
                <button type="button" className="button button-small" disabled={leaving === "busy"} onClick={() => setLeaving("no")}>Cancel</button>
                <button type="button" className="button button-small button-danger" disabled={leaving === "busy"} onClick={removeWorkspace}>
                  {leaving === "busy" ? "Deleting…" : "Delete workspace"}
                </button>
              </div>
            </div>
          )}
        </footer>
      ) : null}
    </Dialog>
  );
}
