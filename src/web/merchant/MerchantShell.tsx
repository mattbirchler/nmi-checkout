import { useEffect, type ReactNode } from "react";
import { followLink } from "../navigate";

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

  return (
    <div className="merchant">
      <header className="topbar">
        <a className="wordmark" href="/" onClick={followLink}>
          <span className="wordmark-nmi">NMI</span> Checkout
        </a>
      </header>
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
