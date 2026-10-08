import { useEffect, useState, type ReactNode } from "react";
import type { PublicCheckout } from "../shared/public";
import type { PublicPortal } from "../shared/portal";
import { fetchPortal } from "./manage/api";
import { ManagePage } from "./manage/ManagePage";
import { fetchPublicCheckout } from "./checkout/api";
import { CheckoutPage } from "./checkout/CheckoutPage";
import { ReceiptPage } from "./checkout/ReceiptPage";
import { LoadFailed, Unavailable } from "./checkout/Unavailable";
import { BuilderPage } from "./merchant/BuilderPage";
import { PortalPage } from "./merchant/portal/PortalPage";
import { HomePage } from "./merchant/HomePage";
import { MerchantShell } from "./merchant/MerchantShell";
import { followLink, usePathname } from "./navigate";
import { hasKeys, useAccountState } from "./merchant/accountStore";
import { BuilderUnavailable } from "./merchant/BuilderUnavailable";
import { KeysWelcome } from "./merchant/keys/KeysWelcome";

type Route =
  | { name: "checkout"; id: string }
  | { name: "receipt"; id: string }
  | { name: "manage"; token: string }
  | { name: "home" }
  | { name: "builder"; id: string }
  | { name: "portal"; id: string }
  | { name: "missing" };

function decode(segment: string): string {
  try { return decodeURIComponent(segment); } catch { return segment; }
}

function matchRoute(pathname: string): Route {
  const receipt = pathname.match(/^\/c\/([^/]+)\/success\/?$/);
  if (receipt) return { name: "receipt", id: decode(receipt[1]!) };
  const checkout = pathname.match(/^\/c\/([^/]+)\/?$/);
  if (checkout) return { name: "checkout", id: decode(checkout[1]!) };
  const manage = pathname.match(/^\/m\/([^/]+)\/?$/);
  if (manage) return { name: "manage", token: decode(manage[1]!) };
  const builder = pathname.match(/^\/builder\/([^/]+)\/?$/);
  if (builder) return { name: "builder", id: decode(builder[1]!) };
  const portal = pathname.match(/^\/portal\/([^/]+)\/?$/);
  if (portal) return { name: "portal", id: decode(portal[1]!) };
  return pathname === "/" ? { name: "home" } : { name: "missing" };
}

/** Shown while the checkout loads. The layout is not known yet, so this is the shape all three share. */
function CheckoutSkeleton() {
  return (
    <div className="notice-page" aria-busy="true">
      <p className="visually-hidden" role="status">Loading checkout</p>
      <div className="skeleton">
        <span className="skeleton-bar" style={{ width: "40%" }} />
        <span className="skeleton-bar skeleton-bar-amount" style={{ width: "55%" }} />
        <span className="skeleton-bar" style={{ width: "70%" }} />
        <span className="skeleton-block" />
        <span className="skeleton-block" />
        <span className="skeleton-block skeleton-block-button" />
      </div>
    </div>
  );
}

function CheckoutRoute({ id }: { id: string }) {
  // undefined: loading. null: not found. "failed": the request for it failed, which another try may fix.
  const [checkout, setCheckout] = useState<PublicCheckout | null | "failed" | undefined>(undefined);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let current = true;
    setCheckout(undefined);
    fetchPublicCheckout(id).then(
      (c) => { if (current) setCheckout(c); },
      () => { if (current) setCheckout("failed"); },
    );
    return () => { current = false; };
  }, [id, tries]);

  if (checkout === undefined) return <CheckoutSkeleton />;
  if (checkout === "failed") return <LoadFailed onRetry={() => setTries((n) => n + 1)} />;
  if (checkout === null) return <Unavailable />;
  return <CheckoutPage checkout={checkout} />;
}

/** A subscriber's portal, opened by the private link in the address. */
function ManageRoute({ token }: { token: string }) {
  // undefined: loading. null: the link no longer works. "failed": it could not be asked, which another try may fix.
  const [portal, setPortal] = useState<PublicPortal | null | "failed" | undefined>(undefined);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let current = true;
    setPortal(undefined);
    fetchPortal(token).then(
      (p) => { if (current) setPortal(p); },
      () => { if (current) setPortal("failed"); },
    );
    return () => { current = false; };
  }, [token, tries]);

  if (portal === undefined) return <CheckoutSkeleton />;
  if (portal === "failed") return <LoadFailed onRetry={() => setTries((n) => n + 1)} />;
  if (portal === null) return (
    <div className="notice-page">
      <main className="notice-card">
        <h1>This link no longer works</h1>
        <p>Contact the business you subscribed with for a new one.</p>
      </main>
    </div>
  );
  return <ManagePage portal={portal} token={token} />;
}

const BackToCheckouts = () => (
  <a className="text-link" href="/" onClick={followLink}>Back to checkouts</a>
);

function MissingPage({ title, text }: { title: string; text: string }) {
  return (
    <MerchantShell title={title}>
      <p className="note">{text}</p>
      <BackToCheckouts />
    </MerchantShell>
  );
}

/**
  What stands in front of every merchant page. A visitor whose account has no keys in either mode is shown the
  keys screen first, and it stays until they choose to go on, so both accounts can be connected in one sitting.
  If the account cannot be read at all, the page is shown and reports its own failure.
*/
function MerchantGate({ children }: { children: ReactNode }) {
  const account = useAccountState();
  const [welcoming, setWelcoming] = useState(false);
  const needsKeys = Boolean(account && account !== "local-only" && !hasKeys(account));
  useEffect(() => { if (needsKeys) setWelcoming(true); }, [needsKeys]);

  if (account === undefined) return <div className="merchant" aria-busy="true" />;
  if (account === "local-only") return <BuilderUnavailable />;
  if (account && (needsKeys || welcoming)) return <KeysWelcome account={account} onDone={() => setWelcoming(false)} />;
  return <>{children}</>;
}

export function App() {
  const route = matchRoute(usePathname());
  switch (route.name) {
    case "checkout":
      return <CheckoutRoute id={route.id} />;
    case "receipt":
      return <ReceiptPage checkoutId={route.id} paymentId={new URLSearchParams(location.search).get("payment")} />;
    case "manage":
      return <ManageRoute token={route.token} />;
    case "home":
      return <MerchantGate><HomePage /></MerchantGate>;
    case "builder":
      // Keyed, so opening another checkout starts a fresh editor instead of carrying this one's state over.
      return <MerchantGate><BuilderPage key={route.id} id={route.id} /></MerchantGate>;
    case "portal":
      return <MerchantGate><PortalPage key={route.id} id={route.id} /></MerchantGate>;
    case "missing":
      return <MissingPage title="Page not found" text="There is nothing at this address." />;
  }
}
