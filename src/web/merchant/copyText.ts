/**
 * The older way to copy: a field holding the text is selected and the browser is asked to copy the selection.
 * It works where there is no clipboard to write to, such as a page opened over plain http on a network address.
 */
function copyByCommand(text: string): boolean {
  const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  // Inside an open dialog the rest of the page cannot take the focus, so the field goes in the dialog.
  const host = before?.closest("dialog") ?? document.body;
  const field = document.createElement("textarea");
  field.value = text;
  field.readOnly = true;
  field.setAttribute("aria-hidden", "true");
  field.style.cssText = "position: fixed; top: 0; left: 0; width: 1px; height: 1px; padding: 0; border: 0; opacity: 0;";
  host.appendChild(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
    before?.focus({ preventScroll: true });
  }
}

/** Puts `text` on the clipboard, and says whether it got there. Never throws. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Refused. The older way may still work.
  }
  return copyByCommand(text);
}
