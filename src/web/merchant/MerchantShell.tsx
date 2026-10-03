import { useEffect, type ReactNode } from "react";
import { useGoogleFont } from "../checkout/useGoogleFont";
import { followLink } from "../navigate";

type Props = {
  /** The page heading, also used for the browser tab. */
  title: string;
  /** Buttons that sit beside the heading. */
  actions?: ReactNode;
  children: ReactNode;
};

/** The frame around every merchant page: the top bar with the product name, then the page heading and content. */
export function MerchantShell({ title, actions, children }: Props) {
  useGoogleFont("Inter");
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
