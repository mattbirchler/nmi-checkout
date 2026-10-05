import { useEffect } from "react";
import { hasKeys } from "../accountStore";
import type { Account } from "../api";
import { useMerchantFont } from "../MerchantShell";
import { KeysCard, KeysHelp } from "./KeysPanel";

const LockIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <rect x="3.25" y="7" width="9.5" height="6.5" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
    <path d="M5.5 7V5.25a2.5 2.5 0 015 0V7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

/**
  The first thing a visitor without keys sees, in place of the builder. It stays up after the first account is
  connected, so the other can be added in the same sitting, and leaves when the visitor says to go on.
*/
export function KeysWelcome({ account, onDone }: { account: Account; onDone: () => void }) {
  useMerchantFont();
  useEffect(() => { document.title = "Connect your account · NMI Checkout"; }, []);
  const ready = hasKeys(account);

  return (
    <div className="merchant">
      <header className="topbar">
        <span className="wordmark"><span className="wordmark-nmi">NMI</span> Checkout</span>
      </header>
      <main className="welcome">
        <p className="welcome-step">{ready ? "You're connected" : "Before you start"}</p>
        <h1 className="welcome-title">Connect your NMI account</h1>
        <p className="welcome-lead">
          Checkouts you build here take payments through your own gateway account. Add your API keys to get started.
          Test keys are the safe place to begin, and you can add live keys now or later.
        </p>

        <div className="keys-stack">
          <KeysCard mode="test" account={account} startOpen autoFocus />
          <KeysCard mode="live" account={account} />
        </div>

        <div className="welcome-go">
          <button type="button" className="button button-primary welcome-continue" disabled={!ready} onClick={onDone}>
            Continue to your checkouts
          </button>
          {ready ? null : <p className="welcome-wait">Connect at least one account to continue.</p>}
        </div>

        <div className="welcome-notes">
          <p className="welcome-safe">
            <LockIcon />
            <span>
              Your secret keys are encrypted before they are stored and are never shown again, here or anywhere else.
              {account.hosted ? " They belong to this browser's workspace, which only this browser can open." : null}
            </span>
          </p>
          <KeysHelp />
        </div>
      </main>
    </div>
  );
}
