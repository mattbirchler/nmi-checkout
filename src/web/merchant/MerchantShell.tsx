import { useEffect, useState, type ReactNode } from "react";
import { followLink } from "../navigate";
import { useAccount } from "./accountStore";
import { KeysDialog } from "./keys/KeysDialog";

const KeyIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <circle cx="5.25" cy="10.75" r="2.5" stroke="currentColor" strokeWidth="1.5" />
    <path d="M7.1 8.9l5.65-5.65M10.5 5.5l1.75 1.75M12.75 3.25L14 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** The interface's own typeface, with the weights it uses. The checkouts it shows bring their own. */
const FONT_URL = "https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600;700&display=swap";

/** Loads the merchant interface's typeface, once, however many pages ask for it. */
export function useMerchantFont() {
  useEffect(() => {
    if (document.head.querySelector(`link[href="${FONT_URL}"]`)) return;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = FONT_URL;
    document.head.appendChild(link);
  }, []);
}

type Props = {
  /** The page heading, also used for the browser tab. */
  title: string;
  /** Buttons that sit beside the heading. */
  actions?: ReactNode;
  children: ReactNode;
};

/** The frame around every merchant page: the top bar with the product name, then the page heading and content. */
export function MerchantShell({ title, actions, children }: Props) {
  useMerchantFont();
  useEffect(() => { document.title = `${title} · NMI Checkout`; }, [title]);
  const account = useAccount();
  const [keysOpen, setKeysOpen] = useState(false);

  return (
    <div className="merchant">
      <header className="topbar">
        <a className="wordmark" href="/" onClick={followLink}>
          <span className="wordmark-nmi">NMI</span> Checkout
        </a>
        {account ? (
          <button type="button" className="button button-small topbar-keys" onClick={() => setKeysOpen(true)}>
            <KeyIcon />API keys
          </button>
        ) : null}
      </header>
      {account ? <KeysDialog open={keysOpen} account={account} onClose={() => setKeysOpen(false)} /> : null}
      <main className="page">
        <div className="page-head">
          <h1 className="page-title">{title}</h1>
          {actions ? <div className="page-actions">{actions}</div> : null}
        </div>
        {children}
      </main>
    </div>
  );
}
