import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { followLink } from "../navigate";
import { BuilderLocalOnly, KeysRequired, merchantApi, type CheckoutSummary } from "./api";
import { refreshAccount } from "./accountStore";
import { BuilderUnavailable } from "./BuilderUnavailable";
import { CheckoutThumb } from "./CheckoutThumb";
import { describeCharge, describeEdited } from "./describe";
import { MerchantShell } from "./MerchantShell";
import { PortalList } from "./portal/PortalList";
import { TemplatePicker } from "./TemplatePicker";

const icon = { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", "aria-hidden": true } as const;
const stroke = { stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const PlusIcon = () => <svg {...icon}><path d="M8 3.25v9.5M3.25 8h9.5" {...stroke} /></svg>;
const DotsIcon = () => (
  <svg {...icon} fill="currentColor">
    <circle cx="3.5" cy="8" r="1.25" /><circle cx="8" cy="8" r="1.25" /><circle cx="12.5" cy="8" r="1.25" />
  </svg>
);
const OpenIcon = () => <svg {...icon}><path d="M9.5 3h3.5v3.5M13 3L7.5 8.5M11.5 9.5v2a1.5 1.5 0 01-1.5 1.5H4.5A1.5 1.5 0 013 11.5V6a1.5 1.5 0 011.5-1.5h2" {...stroke} /></svg>;
const LinkIcon = () => <svg {...icon}><path d="M6.75 9.25a2.75 2.75 0 003.9 0l2-2a2.75 2.75 0 00-3.9-3.9l-.6.6M9.25 6.75a2.75 2.75 0 00-3.9 0l-2 2a2.75 2.75 0 003.9 3.9l.6-.6" {...stroke} /></svg>;
const TrashIcon = () => <svg {...icon}><path d="M3 4.5h10M6.5 4.5V3.25h3V4.5M4.5 4.5l.5 7.75a1 1 0 001 1h4a1 1 0 001-1l.5-7.75M6.75 7v3.5M9.25 7v3.5" {...stroke} /></svg>;

/** The current time, refreshed often enough to keep "5 minutes ago" honest. */
function useNow(everyMs: number): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

type MenuProps = {
  checkout: CheckoutSummary;
  onOpenChange: (open: boolean) => void;
  onCopied: (ok: boolean) => void;
  /** Resolves once the checkout is gone. Rejects if it could not be deleted. */
  onDelete: () => Promise<void>;
};

/** The card's overflow menu. Delete swaps the menu for a confirmation in the same popover. */
function CardMenu({ checkout, onOpenChange, onCopied, onDelete }: MenuProps) {
  const [view, setView] = useState<"closed" | "menu" | "confirm">("closed");
  const [deleting, setDeleting] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const ids = useId();
  const name = checkout.config.name;

  const show = (next: typeof view) => { setView(next); onOpenChange(next !== "closed"); };
  const close = (refocus: boolean) => {
    if (deleting) return;
    show("closed");
    if (refocus) trigger.current?.focus();
  };

  // Focus moves into whatever just opened: the first menu item, or Cancel in the confirmation.
  useEffect(() => {
    if (view !== "closed") popover.current?.querySelector<HTMLElement>("[data-focus-first]")?.focus();
  }, [view]);

  useEffect(() => {
    if (view === "closed") return;
    const onPointerDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  });

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      close(true);
      return;
    }
    const selector = view === "menu" ? '[role="menuitem"]' : "button";
    const items = Array.from(popover.current?.querySelectorAll<HTMLElement>(selector) ?? []);
    const at = items.indexOf(document.activeElement as HTMLElement);
    const focus = (i: number) => { e.preventDefault(); items[(i + items.length) % items.length]?.focus(); };

    if (view === "menu") {
      if (e.key === "ArrowDown") focus(at + 1);
      else if (e.key === "ArrowUp") focus(at - 1);
      else if (e.key === "Home") focus(0);
      else if (e.key === "End") focus(items.length - 1);
      // Tab leaves a menu, as it does a native one.
      else if (e.key === "Tab") close(true);
    } else if (e.key === "Tab") {
      // The confirmation holds focus until it is answered.
      focus(at + (e.shiftKey ? -1 : 1));
    }
  }

  async function copy() {
    close(true);
    try {
      await navigator.clipboard.writeText(checkout.url);
      onCopied(true);
    } catch {
      onCopied(false);
    }
  }

  async function confirmDelete() {
    setDeleting(true);
    try {
      await onDelete();
    } catch {
      setDeleting(false);
      setView("closed");
      onOpenChange(false);
      trigger.current?.focus();
    }
  }

  return (
    <div className="card-menu" ref={root}>
      <button
        ref={trigger} type="button" className="icon-button" aria-label={`Actions for ${name}`}
        aria-haspopup="menu" aria-expanded={view !== "closed"}
        onClick={() => (view === "closed" ? show("menu") : close(false))}
        onKeyDown={(e) => { if (e.key === "ArrowDown" && view === "closed") { e.preventDefault(); show("menu"); } }}
      >
        <DotsIcon />
      </button>

      {view === "menu" ? (
        <div className="popover menu" role="menu" aria-label={`Actions for ${name}`} ref={popover} onKeyDown={onKeyDown}>
          <a
            role="menuitem" tabIndex={-1} data-focus-first className="menu-item"
            href={checkout.url} target="_blank" rel="noopener" onClick={() => close(true)}
          >
            <OpenIcon />Open checkout
          </a>
          <button type="button" role="menuitem" tabIndex={-1} className="menu-item" onClick={copy}>
            <LinkIcon />Copy link
          </button>
          <div className="menu-rule" role="separator" />
          <button type="button" role="menuitem" tabIndex={-1} className="menu-item menu-item-danger" onClick={() => show("confirm")}>
            <TrashIcon />Delete
          </button>
        </div>
      ) : null}

      {view === "confirm" ? (
        <div
          className="popover confirm" role="alertdialog" ref={popover} onKeyDown={onKeyDown}
          aria-labelledby={`${ids}-title`} aria-describedby={`${ids}-text`}
        >
          <p className="confirm-title" id={`${ids}-title`}>Delete this checkout?</p>
          <p className="confirm-text" id={`${ids}-text`}>Its link will stop working for anyone who has it. This cannot be undone.</p>
          <div className="confirm-actions">
            <button type="button" className="button button-small" data-focus-first disabled={deleting} onClick={() => close(true)}>
              Cancel
            </button>
            <button type="button" className="button button-small button-danger" disabled={deleting} onClick={confirmDelete}>
              {deleting ? "Deleting…" : "Delete"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

type CardProps = Omit<MenuProps, "onOpenChange"> & { now: Date };

function CheckoutCard({ checkout, now, onCopied, onDelete }: CardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const { config } = checkout;
  const live = config.mode === "live";

  return (
    <li className="card" data-menu-open={menuOpen ? "" : undefined}>
      <CheckoutThumb config={config} />
      <div className="card-body">
        <div className="card-head">
          <h2 className="card-name">
            {/* The link stretches over the whole card, so the card is one target named by the checkout. */}
            <a className="card-link" href={`/builder/${encodeURIComponent(checkout.id)}`} onClick={followLink}>
              {config.name}
            </a>
          </h2>
          {/* Beside the name, not with the mode below: that row is full once it says when the checkout was edited. */}
          {config.surcharge.enabled ? <span className="card-tag">Surcharge</span> : null}
        </div>
        <p className="card-charge">{describeCharge(config.charge)}</p>
        <div className="card-meta">
          <span className="badge" data-mode={config.mode}>{live ? "Live" : "Test"}</span>
          <span className="card-edited">{describeEdited(checkout.updatedAt, now)}</span>
          {/* Last in the card, so its popover hangs below the card and covers none of it. */}
          <CardMenu checkout={checkout} onOpenChange={setMenuOpen} onCopied={onCopied} onDelete={onDelete} />
        </div>
      </div>
    </li>
  );
}

function EmptyState({ onNew }: { onNew: () => void }) {
  return (
    <section className="empty">
      <div className="empty-art" aria-hidden="true">
        <span className="empty-sheet" /><span className="empty-sheet" /><span className="empty-sheet" />
      </div>
      <h2 className="empty-title">Create your first checkout</h2>
      <p className="empty-text">
        A checkout is a payment page with its own link. Share the link and your customers can pay you, no website needed.
      </p>
      <button type="button" className="button button-primary" data-new-checkout onClick={onNew}>
        <PlusIcon />New checkout
      </button>
    </section>
  );
}

// The last list seen, shown at once when the merchant comes back from the builder while a fresh one loads.
let lastSeen: CheckoutSummary[] | null = null;

export function HomePage() {
  // undefined: loading. null: the list could not be loaded.
  const [checkouts, setCheckouts] = useState<CheckoutSummary[] | null | undefined>(lastSeen ?? undefined);
  const [picking, setPicking] = useState(false);
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const page = useRef<HTMLDivElement>(null);
  // Where focus goes once a deleted card has left the page.
  const focusAfterDelete = useRef<number | null>(null);
  const now = useNow(30_000);

  // The server answers the builder only on its own machine, and this is another one.
  const [localOnly, setLocalOnly] = useState(false);
  const retried = useRef(false);

  const load = () => {
    merchantApi.listCheckouts().then(
      setCheckouts,
      (error) => {
        if (error instanceof BuilderLocalOnly) setLocalOnly(true);
        // This browser's workspace is gone (removed, or its cookie cleared): the account says so, and the keys screen takes over.
        // Where the server lends a test account, asking gives this browser a new workspace: the list is read once more.
        else if (error instanceof KeysRequired) {
          lastSeen = null;
          const again = !retried.current;
          retried.current = true;
          void refreshAccount().then(() => { if (again) load(); });
        }
        // A list already on the page stays there if refreshing it fails.
        else setCheckouts((current) => current ?? null);
      },
    );
  };
  useEffect(load, []);
  useEffect(() => { if (checkouts) lastSeen = checkouts; }, [checkouts]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(timer);
  }, [toast]);
  const say = (text: string) => setToast({ id: Date.now(), text });

  useEffect(() => {
    const index = focusAfterDelete.current;
    if (index === null) return;
    focusAfterDelete.current = null;
    const links = list.current?.querySelectorAll<HTMLElement>(".card-link");
    const next = links?.[Math.min(index, links.length - 1)]
      ?? page.current?.querySelector<HTMLElement>("[data-new-checkout]");
    next?.focus();
  }, [checkouts]);

  async function remove(checkout: CheckoutSummary) {
    try {
      await merchantApi.deleteCheckout(checkout.id);
    } catch (error) {
      say("The checkout could not be deleted. Try again.");
      throw error;
    }
    focusAfterDelete.current = checkouts?.findIndex((c) => c.id === checkout.id) ?? null;
    setCheckouts((current) => current?.filter((c) => c.id !== checkout.id));
    say(`Deleted "${checkout.config.name}"`);
  }

  if (localOnly) return <BuilderUnavailable />;

  const openPicker = () => setPicking(true);
  const hasCheckouts = Array.isArray(checkouts) && checkouts.length > 0;

  return (
    <MerchantShell
      title="Checkouts"
      actions={hasCheckouts ? (
        <button type="button" className="button button-primary" data-new-checkout onClick={openPicker}>
          <PlusIcon />New checkout
        </button>
      ) : null}
    >
      <div ref={page}>
        {checkouts === undefined ? (
          <div className="grid" aria-busy="true">
            <p className="visually-hidden" role="status">Loading checkouts</p>
            {Array.from({ length: 4 }, (_, i) => <div key={i} className="card card-loading" />)}
          </div>
        ) : checkouts === null ? (
          <section className="empty" role="alert">
            <h2 className="empty-title">Your checkouts could not be loaded</h2>
            <p className="empty-text">Check your connection and try again.</p>
            <button type="button" className="button" onClick={() => { setCheckouts(undefined); load(); }}>Try again</button>
          </section>
        ) : checkouts.length === 0 ? (
          <EmptyState onNew={openPicker} />
        ) : (
          <ul className="grid" ref={list}>
            {checkouts.map((c) => (
              <CheckoutCard
                key={c.id} checkout={c} now={now} onDelete={() => remove(c)}
                onCopied={(ok) => say(ok ? "Link copied" : "The link could not be copied")}
              />
            ))}
          </ul>
        )}
        {Array.isArray(checkouts) ? <PortalList now={now} onSay={say} /> : null}
      </div>

      <TemplatePicker open={picking} onClose={() => setPicking(false)} />

      <div className="toast-region" role="status" aria-live="polite">
        {toast ? <div className="toast" key={toast.id}>{toast.text}</div> : null}
      </div>
    </MerchantShell>
  );
}
