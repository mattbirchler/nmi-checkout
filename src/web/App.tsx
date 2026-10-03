import { useEffect, useState } from "react";
import type { PublicCheckout } from "../shared/public";
import { fetchPublicCheckout } from "./checkout/api";
import { CheckoutPage } from "./checkout/CheckoutPage";
import { ReceiptPage } from "./checkout/ReceiptPage";
import { Unavailable } from "./checkout/Unavailable";

type Route =
  | { name: "checkout"; id: string }
  | { name: "receipt"; id: string }
  | { name: "home" };

function decode(segment: string): string {
  try { return decodeURIComponent(segment); } catch { return segment; }
}

function matchRoute(pathname: string): Route {
  const receipt = pathname.match(/^\/c\/([^/]+)\/success\/?$/);
  if (receipt) return { name: "receipt", id: decode(receipt[1]!) };
  const checkout = pathname.match(/^\/c\/([^/]+)\/?$/);
  if (checkout) return { name: "checkout", id: decode(checkout[1]!) };
  return { name: "home" };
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

export function App() {
  const route = matchRoute(location.pathname);
  switch (route.name) {
    case "checkout":
      return <CheckoutRoute id={route.id} />;
    case "receipt":
      return <ReceiptPage checkoutId={route.id} paymentId={new URLSearchParams(location.search).get("payment")} />;
    case "home":
      return (
        <div className="notice-page">
          <main className="notice-card"><h1>NMI Checkout</h1></main>
        </div>
      );
  }
}
