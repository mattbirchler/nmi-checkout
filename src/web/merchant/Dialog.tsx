import { useEffect, useRef, type ReactNode } from "react";

type Props = {
  open: boolean;
  /** Called when the dialog closes, however it was closed: Escape, the backdrop, or a button inside it. */
  onClose: () => void;
  /** The id of the element that names the dialog, and of the one that describes it. */
  labelledBy: string;
  describedBy?: string;
  /** "alertdialog" for a question that must be answered before going on. */
  role?: "dialog" | "alertdialog";
  /** A class for the dialog's own size and look, on top of the shared one. */
  className?: string;
  /** While true the dialog cannot be dismissed: something it started is still running. */
  busy?: boolean;
  /** Change it when what the dialog shows is replaced while it is open, and the focus moves to the new content. */
  contentKey?: string;
  children: ReactNode;
};

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/**
 * A modal dialog. The browser's own <dialog> does the hard parts: focus moves in, Tab stays inside, Escape
 * closes it, the page behind cannot be reached, and focus goes back to whatever opened it. This adds closing
 * on a click outside and keeps the page behind from scrolling. Mark the control that should take the focus
 * with `data-autofocus`; without one the first control gets it.
 */
export function Dialog({ open, onClose, labelledBy, describedBy, role, className, busy, contentKey, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  // A press that began inside and ended outside (selecting text, say) is not a click on the backdrop.
  const pressedOutside = useRef(false);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
      el.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  // The control that had the focus is gone with the old content, so the focus would fall out of the dialog.
  useEffect(() => {
    const el = dialog.current;
    if (el?.open && !el.contains(document.activeElement)) el.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  }, [contentKey]);

  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    return () => { root.style.overflow = before; };
  }, [open]);

  return (
    <dialog
      ref={dialog} className={className ? `modal ${className}` : "modal"} role={role}
      aria-labelledby={labelledBy} aria-describedby={describedBy}
      onClose={onClose}
      onCancel={(e) => { if (busy) e.preventDefault(); }}
      onKeyDown={(e) => {
        // The browser lets Tab run on from the last control to its own toolbar. Here it goes round instead.
        if (e.key !== "Tab") return;
        const stops = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
        const first = stops[0], last = stops.at(-1);
        if (!first || !last) return;
        const at = document.activeElement;
        if (e.shiftKey ? at === first : at === last) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        }
      }}
      // Everything inside sits in .modal-body, so a click on the dialog itself is a click on the backdrop.
      onPointerDown={(e) => { pressedOutside.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (e.target === e.currentTarget && pressedOutside.current && !busy) e.currentTarget.close(); }}
    >
      {open ? <div className="modal-body">{children}</div> : null}
    </dialog>
  );
}
