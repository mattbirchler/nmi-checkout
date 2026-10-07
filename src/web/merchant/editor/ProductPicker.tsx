import { useId, useMemo, useState } from "react";
import { formatMoney } from "../../../shared/amount";
import { sellable, type Product } from "../../../shared/products";
import { Dialog } from "../Dialog";
import { CloseIcon } from "./controls";

/** undefined: being asked. null: no answer, or no keys for the mode. */
export type ProductList = Product[] | null | undefined;

const SearchIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <circle cx="7" cy="7" r="4.25" stroke="currentColor" strokeWidth="1.5" />
    <path d="M10.25 10.25L13.5 13.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

/** Why a product cannot be added, said on its row. */
function unavailable(p: Product, added: ReadonlySet<string>): string | null {
  if (added.has(p.sku)) return "On this checkout";
  if (!sellable(p)) return `Priced in ${p.currency}`;
  return null;
}

/**
 * The account's Product Manager, to pick a line item from. Choosing a product adds it and closes the dialog.
 * A product already on the checkout, or priced in another currency, is listed but cannot be chosen.
 */
export function ProductPicker({ open, products, added, mode, onPick, onRetry, onClose }: {
  open: boolean; products: ProductList; added: ReadonlySet<string>; mode: "test" | "live";
  onPick: (product: Product) => void; onRetry: () => void; onClose: () => void;
}) {
  const ids = useId();
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (products ?? []).filter((p) => !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q));
  }, [products, query]);

  return (
    <Dialog open={open} onClose={() => { setQuery(""); onClose(); }} labelledBy={`${ids}-title`} describedBy={`${ids}-text`} className="products">
      <header className="products-head">
        <div>
          <h2 className="modal-title" id={`${ids}-title`}>Add from Product Manager</h2>
          <p className="modal-text" id={`${ids}-text`}>
            Products in your {mode} account. An item you add keeps following its product: change the price there and it changes here.
          </p>
        </div>
        <form method="dialog"><button className="icon-button" aria-label="Close"><CloseIcon /></button></form>
      </header>

      {products === undefined ? (
        <p className="products-note" role="status">Loading your products</p>
      ) : products === null ? (
        <div className="products-note" role="alert">
          <p>Product Manager could not be reached for this account.</p>
          <button type="button" className="button button-small" onClick={onRetry}>Try again</button>
        </div>
      ) : products.length === 0 ? (
        <p className="products-note">There are no products in this account yet. Add them in Product Manager, then come back.</p>
      ) : (
        <>
          <label className="products-search">
            <span className="visually-hidden">Search products</span>
            <SearchIcon />
            <input
              type="search" data-autofocus value={query} placeholder="Search by name or SKU" autoComplete="off" spellCheck={false}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {shown.length ? (
            <ul className="products-list" aria-label="Products">
              {shown.map((p) => {
                const why = unavailable(p, added);
                return (
                  <li key={p.sku}>
                    <button type="button" className="product" disabled={why !== null} onClick={() => { setQuery(""); onPick(p); }}>
                      <span className="product-image" aria-hidden="true">
                        {p.imageUrl ? <img src={p.imageUrl} alt="" loading="lazy" /> : p.name.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="product-text">
                        <span className="product-name">{p.name}</span>
                        <span className="product-sku">SKU {p.sku}{why ? ` · ${why}` : ""}</span>
                      </span>
                      <span className="product-price">
                        {sellable(p) ? formatMoney(p.unitAmount) : ""}
                        {sellable(p) && p.unitTax > 0 ? <small>+ {formatMoney(p.unitTax)} tax</small> : null}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="products-note">No product matches "{query.trim()}".</p>
          )}
        </>
      )}
    </Dialog>
  );
}
