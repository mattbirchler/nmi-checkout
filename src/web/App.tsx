import { useEffect, useState } from "react";
import type { PublicCheckout } from "../shared/public";
import { fetchPublicCheckout } from "./checkout/api";
import { CheckoutPage } from "./checkout/CheckoutPage";
import { ReceiptPage } from "./checkout/ReceiptPage";
import { Unavailable } from "./checkout/Unavailable";
import { merchantApi, type CheckoutView } from "./merchant/api";
import { HomePage } from "./merchant/HomePage";
import { MerchantShell } from "./merchant/MerchantShell";
import { followLink, usePathname } from "./navigate";

type Route =
  | { name: "checkout"; id: string }
  | { name: "receipt"; id: string }
  | { name: "home" }
  | { name: "builder"; id: string }
  | { name: "missing" };

function decode(segment: string): string {
  try { return decodeURIComponent(segment); } catch { return segment; }
}

function matchRoute(pathname: string): Route {
  const receipt = pathname.match(/^\/c\/([^/]+)\/success\/?$/);
  if (receipt) return { name: "receipt", id: decode(receipt[1]!) };
  const checkout = pathname.match(/^\/c\/([^/]+)\/?$/);
  if (checkout) return { name: "checkout", id: decode(checkout[1]!) };
  const builder = pathname.match(/^\/builder\/([^/]+)\/?$/);
  if (builder) return { name: "builder", id: decode(builder[1]!) };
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
  // undefined: loading. null: not found.
  const [checkout, setCheckout] = useState<PublicCheckout | null | undefined>(undefined);

  useEffect(() => {
    let current = true;
    setCheckout(undefined);
    fetchPublicCheckout(id)
      .catch(() => null)
      .then((c) => { if (current) setCheckout(c); });
    return () => { current = false; };
  }, [id]);

  if (checkout === undefined) return <CheckoutSkeleton />;
  if (checkout === null) return <Unavailable />;
  return <CheckoutPage checkout={checkout} />;
}

const BackToCheckouts = () => (
  <a className="text-link" href="/" onClick={followLink}>Back to checkouts</a>
);

/** Stands in for the builder until it exists: enough to show which checkout was opened and a way back. */
function BuilderPlaceholder({ id }: { id: string }) {
  // undefined: loading. null: not found.
  const [checkout, setCheckout] = useState<CheckoutView | null | undefined>(undefined);

  useEffect(() => {
    let current = true;
    setCheckout(undefined);
    merchantApi.getCheckout(id)
      .catch(() => null)
      .then((c) => { if (current) setCheckout(c); });
    return () => { current = false; };
  }, [id]);

  if (checkout === undefined) return <MerchantShell title="Checkout"><p className="note" role="status">Loading</p></MerchantShell>;
  if (checkout === null) return <MissingPage title="Checkout not found" text="This checkout does not exist, or it was deleted." />;
  return (
    <MerchantShell title={checkout.config.name}>
      <p className="note">The builder for this checkout is coming next.</p>
      <BackToCheckouts />
    </MerchantShell>
  );
}

function MissingPage({ title, text }: { title: string; text: string }) {
  return (
    <MerchantShell title={title}>
      <p className="note">{text}</p>
      <BackToCheckouts />
    </MerchantShell>
  );
}

export function App() {
  const route = matchRoute(usePathname());
  switch (route.name) {
    case "checkout":
      return <CheckoutRoute id={route.id} />;
    case "receipt":
      return <ReceiptPage checkoutId={route.id} paymentId={new URLSearchParams(location.search).get("payment")} />;
    case "home":
      return <HomePage />;
    case "builder":
      return <BuilderPlaceholder id={route.id} />;
    case "missing":
      return <MissingPage title="Page not found" text="There is nothing at this address." />;
  }
}
