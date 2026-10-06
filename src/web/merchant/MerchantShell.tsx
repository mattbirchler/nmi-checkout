import { useEffect, useState, type ReactNode } from "react";
import { followLink } from "../navigate";
import { useAccount } from "./accountStore";
import { KeysDialog } from "./keys/KeysDialog";
import logoUrl from "./nmi-logo.webp";

/** NMI's logo, drawn for a dark background. Decorative beside a label, so it has no text of its own. */
export const NmiLogo = () => <img className="nmi-logo" src={logoUrl} width="62" height="20" alt="" />;

const icon = (d: string) => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);

/**
  Where Checkout sits among the portal's other tools. Only Checkout is real here: the rest are shown for
  context and go nowhere.
*/
const NAV: { heading: string; items: { label: string; icon: string; current?: boolean }[] }[] = [
  {
    heading: "Payments",
    items: [
      { label: "Dashboard", icon: "M2.5 7 8 2.5 13.5 7v6.5h-3.75V10h-3.5v3.5H2.5z" },
      { label: "Virtual Terminal", icon: "M2 3.5h12v7H2zM5.5 13.5h5M8 10.5v3" },
      { label: "Transactions", icon: "M3 5h10M10.5 2.5 13 5l-2.5 2.5M13 11H3M5.5 8.5 3 11l2.5 2.5" },
      { label: "Customer Vault", icon: "M8 8.25a2.75 2.75 0 1 0 0-5.5 2.75 2.75 0 0 0 0 5.5zM2.75 13.5c.6-2.2 2.6-3.5 5.25-3.5s4.65 1.3 5.25 3.5" },
      { label: "Recurring", icon: "M13 8a5 5 0 0 1-8.9 3.1M3 8a5 5 0 0 1 8.9-3.1M12.2 2.5v2.6H9.6M3.8 13.5v-2.6h2.6" },
      { label: "Invoicing", icon: "M4 2h8v12l-2-1.25L8 14l-2-1.25L4 14zM6.25 5.5h3.5M6.25 8h3.5" },
    ],
  },
  {
    heading: "Sell online",
    items: [
      { label: "Checkout", icon: "M1.75 4.5a1 1 0 0 1 1-1h10.5a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1zM1.75 6.75h12.5M10 10h2", current: true },
      { label: "Products", icon: "M2.5 5 8 2.25 13.5 5v6L8 13.75 2.5 11zM2.5 5 8 7.75 13.5 5M8 7.75v6" },
    ],
  },
  {
    heading: "Account",
    items: [
      { label: "Reports", icon: "M2.5 13.5h11M4.5 11V7.5M8 11V3.5M11.5 11V6" },
      { label: "Settings", icon: "M2.5 4.75h6.25M11.75 4.75h1.75M2.5 11.25h1.75M7.25 11.25h6.25M10.25 6.25a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM5.75 12.75a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z" },
    ],
  },
];

const KeyIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <circle cx="5.25" cy="10.75" r="2.5" stroke="currentColor" strokeWidth="1.5" />
    <path d="M7.1 8.9l5.65-5.65M10.5 5.5l1.75 1.75M12.75 3.25L14 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** The interface's own typeface, with the weights it uses. The checkouts it shows bring their own. */
const FONT_URL = "https://fonts.googleapis.com/css2?family=Public+Sans:wght@400;500;600;700&display=swap";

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

/** The frame around every merchant page: the portal's top bar and side navigation, then the page heading and content. */
export function MerchantShell({ title, actions, children }: Props) {
  useMerchantFont();
  useEffect(() => { document.title = `${title} · NMI Checkout`; }, [title]);
  const account = useAccount();
  const [keysOpen, setKeysOpen] = useState(false);

  return (
    <div className="merchant">
      <header className="topbar">
        <a className="wordmark" href="/" onClick={followLink} aria-label="NMI Checkout: all checkouts">
          <NmiLogo />
        </a>
        {account ? (
          <button type="button" className="button button-small topbar-keys" onClick={() => setKeysOpen(true)}>
            <KeyIcon />API keys
          </button>
        ) : null}
      </header>
      {account ? <KeysDialog open={keysOpen} account={account} onClose={() => setKeysOpen(false)} /> : null}
      <div className="portal">
        <nav className="sidenav" aria-label="Portal">
          {NAV.map((group) => (
            <div className="sidenav-group" key={group.heading}>
              <p className="sidenav-heading">{group.heading}</p>
              {group.items.map((item) => item.current ? (
                <a className="sidenav-item" key={item.label} href="/" onClick={followLink} aria-current="page">
                  {icon(item.icon)}{item.label}
                </a>
              ) : (
                <span className="sidenav-item" key={item.label} aria-disabled="true" title="Shown for context. Not part of this concept.">
                  {icon(item.icon)}{item.label}
                </span>
              ))}
            </div>
          ))}
        </nav>
        <main className="page">
          <div className="page-head">
            <h1 className="page-title">{title}</h1>
            {actions ? <div className="page-actions">{actions}</div> : null}
          </div>
          {children}
        </main>
      </div>
    </div>
  );
}
