import { useEffect, useId, useRef, useState } from "react";
import { copyText } from "./copyText";
import { Dialog } from "./Dialog";
import { qrSvg } from "./qr";
import type { SaveStatus } from "./saveQueue";
import { linkProblem } from "./saveState";
import { shareLinks } from "./shareLinks";
import { CopyButton } from "./dev/CodeBlock";
import type { CheckoutEditor } from "./useCheckoutEditor";

const icon = { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", "aria-hidden": true } as const;
const stroke = { stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const LinkIcon = () => <svg {...icon}><path d="M6.75 9.25a2.75 2.75 0 003.9 0l2-2a2.75 2.75 0 00-3.9-3.9l-.6.6M9.25 6.75a2.75 2.75 0 00-3.9 0l-2 2a2.75 2.75 0 003.9 3.9l.6-.6" {...stroke} /></svg>;
const CopyIcon = () => <svg {...icon}><rect x="5.75" y="5.75" width="7.5" height="7.5" rx="1.75" {...stroke} /><path d="M10.25 5.5V4.5a1.75 1.75 0 00-1.75-1.75h-4A1.75 1.75 0 002.75 4.5v4a1.75 1.75 0 001.75 1.75h1" {...stroke} /></svg>;
const CheckIcon = () => <svg {...icon}><path d="M3.5 8.5l3 3 6-6.5" {...stroke} strokeWidth={1.75} /></svg>;
const OpenIcon = () => <svg {...icon}><path d="M9.5 3h3.5v3.5M13 3L7.5 8.5M11.5 9.5v2a1.5 1.5 0 01-1.5 1.5H4.5A1.5 1.5 0 013 11.5V6a1.5 1.5 0 011.5-1.5h2" {...stroke} /></svg>;
const CloseIcon = () => <svg {...icon}><path d="M4 4l8 8M12 4l-8 8" {...stroke} /></svg>;

/** How long "Get link" waits for a save that is on its way before opening without it. */
const SAVE_WAIT_MS = 3000;
/** How long the copy button says "Copied". */
const COPIED_MS = 2000;

/** An address as it is shown: without its scheme, which reads better. What is copied and opened is the whole link. */
const bare = (url: string) => url.replace(/^https?:\/\//, "");

/** The QR code for a link. Drawn here, in the browser: the link goes nowhere to be turned into a picture. */
function QrCode({ url }: { url: string }) {
  // null: being drawn. false: it could not be drawn.
  const [svg, setSvg] = useState<string | false | null>(null);
  useEffect(() => {
    let current = true;
    setSvg(null);
    qrSvg(url).then((markup) => { if (current) setSvg(markup); }, () => { if (current) setSvg(false); });
    return () => { current = false; };
  }, [url]);
  if (svg === false) return <p className="share-qr share-qr-failed" role="status">Couldn't draw the QR code. The link above still works.</p>;
  // The markup comes from the QR library, made from the link alone. Nothing a customer or merchant typed is in it.
  return <div className="share-qr" role="img" aria-label="QR code for this checkout's link" dangerouslySetInnerHTML={svg ? { __html: svg } : undefined} />;
}

type Props = {
  editor: CheckoutEditor;
  /** The customer's link to this checkout. */
  url: string;
  /** Opens the part of the builder that holds the first field that cannot be saved. */
  onFix: () => void;
};

/**
 * "Get link": the checkout's address, a button to copy it, one to open it, and a QR code for a phone.
 * Whatever is waiting is saved first. The link is only handed out when what is on screen has been saved;
 * otherwise the dialog says why not, and what to do about it.
 */
export function GetLink({ editor, url, onFix }: Props) {
  const [open, setOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  const [copied, setCopied] = useState<"no" | "yes" | "failed">("no");
  const [retrying, setRetrying] = useState(false);
  const linkBox = useRef<HTMLSpanElement>(null);
  const networkBox = useRef<HTMLSpanElement>(null);
  const ids = useId();

  const config = editor.validConfig!;
  const live = config.mode === "live";
  // Nothing can be edited while the dialog is open, so the state only moves when a save is retried and gets through.
  const state = editor.status.state;
  const problem = open ? linkProblem(state) : null;

  useEffect(() => {
    if (copied === "no") return;
    const timer = setTimeout(() => setCopied("no"), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  /** Saves whatever is waiting and says how that went, giving up on a save that takes too long. */
  function settle(): Promise<SaveStatus["state"]> {
    const slow = new Promise<SaveStatus["state"]>((resolve) => setTimeout(() => resolve("saving"), SAVE_WAIT_MS));
    return Promise.race([editor.flush(), slow]);
  }

  async function show() {
    if (opening) return;
    setOpening(true);
    await settle();
    setOpening(false);
    setCopied("no");
    setOpen(true);
  }

  async function copy() {
    // Saved again first, so the link never goes out ahead of a change.
    if (linkProblem(await editor.flush())) return;
    if (await copyText(url)) return setCopied("yes");
    // It could not be copied. The link is selected instead, ready for the merchant's own copy.
    const range = document.createRange();
    if (linkBox.current) {
      range.selectNodeContents(linkBox.current);
      const selection = getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
    setCopied("failed");
  }

  async function retry() {
    setRetrying(true);
    await settle();
    setRetrying(false);
  }

  function fix() {
    setOpen(false);
    onFix();
  }

  const shown = bare(url);
  const cut = shown.indexOf("/");
  // A builder open on this computer has a link a phone cannot use, so the code holds the server's address on
  // the network. The link shown and copied stays the page's own: it is the one that works here.
  const { qrLink, networkLink, caption } = shareLinks(new URL(url).origin, editor.account?.lanOrigin, url.slice(url.lastIndexOf("/") + 1));

  return (
    <>
      <button type="button" className="button button-primary builder-link" aria-haspopup="dialog" aria-busy={opening || undefined} onClick={show}>
        <LinkIcon />Get link
      </button>

      <Dialog open={open} onClose={() => setOpen(false)} className="share" contentKey={problem ? "problem" : "link"} labelledBy={`${ids}-title`} describedBy={problem ? `${ids}-problem` : undefined}>
        {live && !problem ? <p className="live-banner"><span className="live-dot" aria-hidden="true" />Live: real payments</p> : null}
        <header className="share-head">
          <div className="share-heading">
            <h2 className="modal-title" id={`${ids}-title`}>{problem ? "The link isn't ready yet" : "Share this checkout"}</h2>
            <p className="share-name">{config.name}</p>
          </div>
          <button type="button" className="icon-button" aria-label="Close" onClick={() => setOpen(false)}><CloseIcon /></button>
        </header>

        {problem ? (
          <div className="share-problem">
            <p className="share-problem-text" id={`${ids}-problem`} role="status">{problem}</p>
            <div className="modal-actions">
              {state === "invalid" ? (
                <button type="button" className="button button-primary share-action" data-autofocus onClick={fix}>Show me the field</button>
              ) : state === "gone" ? (
                <button type="button" className="button" data-autofocus onClick={() => setOpen(false)}>Close</button>
              ) : (
                <button type="button" className="button button-primary share-action" data-autofocus disabled={retrying} onClick={retry}>
                  {retrying ? "Saving" : "Try again"}
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="share-link">
              <p className="share-url">
                <span className="visually-hidden">Checkout link: </span>
                {/* Only the address is in here, so selecting it selects exactly what is to be copied. */}
                <span className="share-url-text" ref={linkBox}>
                <span className="share-url-host">{cut < 0 ? shown : shown.slice(0, cut)}</span>
                {cut < 0 ? null : <span className="share-url-path">{shown.slice(cut)}</span>}
                </span>
              </p>
              <button type="button" className="button button-primary share-copy" data-autofocus data-copied={copied === "yes" ? "" : undefined} data-failed={copied === "failed" ? "" : undefined} onClick={copy}>
                {/* The labels share one cell, so the button is as wide as the longest and does not move when they swap. */}
                <span className="share-copy-label" aria-hidden={copied !== "no"}><CopyIcon />Copy link</span>
                <span className="share-copy-label" aria-hidden={copied !== "yes"}><CheckIcon />Copied</span>
                <span className="share-copy-label" aria-hidden={copied !== "failed"}><CloseIcon />Couldn't copy</span>
              </button>
            </div>
            <p className="visually-hidden" role="status">
              {copied === "yes" ? "Link copied" : copied === "failed" ? "The link could not be copied. It is selected, ready to copy." : ""}
            </p>
            {copied === "failed" ? <p className="share-note share-note-warn">Couldn't copy automatically. The link is selected, so press Ctrl or Command and C.</p> : null}

            <div className="share-more">
              <figure className="share-code">
                <QrCode url={qrLink} />
                {caption ? <figcaption className="share-caption">{caption}</figcaption> : null}
              </figure>
              <div className="share-side">
                <p className="share-side-title">Scan to open on a phone</p>
                {networkLink ? (
                  <>
                    <p className="share-note">Point the phone's camera at the code. It opens the checkout at this computer's network address:</p>
                    <p className="share-network">
                      <span className="share-network-url" ref={networkBox}>{bare(networkLink)}</span>
                      <CopyButton text={networkLink} label="Copy network link" className="button button-small dev-copy-link" fallback={() => networkBox.current} />
                    </p>
                  </>
                ) : caption ? (
                  <p className="share-note">The link above only works here. Connect this computer to Wi-Fi to open the checkout on a phone.</p>
                ) : (
                  <p className="share-note">Point a phone's camera at the code, or send the link by email or text.</p>
                )}
                <div className="share-side-foot">
                  <a className="button" href={url} target="_blank" rel="noopener">Open checkout<OpenIcon /></a>
                  {live
                    ? <p className="share-mode" data-mode="live">Customers are charged for real</p>
                    : <p className="share-mode" data-mode="test">Test mode: no real charges</p>}
                </div>
              </div>
            </div>
          </>
        )}
      </Dialog>
    </>
  );
}
