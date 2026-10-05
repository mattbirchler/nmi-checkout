import { useId, useState, type FormEvent } from "react";
import { setAccount } from "../accountStore";
import { merchantApi, type Account, type Mode } from "../api";
import { EMPTY_KEYS, fieldsToSend, missingFields, shortKey, type KeyValues } from "./keyFields";

const icon = { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", "aria-hidden": true } as const;
const stroke = { stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;
const CheckIcon = () => <svg {...icon}><path d="M3.5 8.5l3 3 6-7" {...stroke} strokeWidth={1.75} /></svg>;
const EyeIcon = ({ off }: { off: boolean }) => (
  <svg {...icon}>
    <path d="M1.75 8S4 3.75 8 3.75 14.25 8 14.25 8 12 12.25 8 12.25 1.75 8 1.75 8z" {...stroke} />
    <circle cx="8" cy="8" r="1.75" {...stroke} />
    {off ? <path d="M3 13L13 3" {...stroke} /> : null}
  </svg>
);

const ABOUT: Record<Mode, { title: string; about: string; add: string; connect: string }> = {
  test: {
    title: "Test account", add: "Add test keys", connect: "Connect test account",
    about: "For trying things out. Payments are pretend and no card is ever charged.",
  },
  live: {
    title: "Live account", add: "Add live keys", connect: "Connect live account",
    about: "For real payments. Checkouts set to Live charge real cards.",
  },
};

type FieldProps = {
  name: keyof KeyValues; label: string; hint: string; optional?: boolean; secret?: boolean; placeholder?: string;
  value: string; error?: string; autoFocus?: boolean; onChange: (value: string) => void;
};

function KeyField({ name, label, hint, optional, secret, placeholder, value, error, autoFocus, onChange }: FieldProps) {
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <div className="keys-field">
      <label className="ed-label" htmlFor={id}>
        {label}{optional ? <span className="keys-optional"> Optional</span> : null}
      </label>
      <div className="keys-input">
        <input
          id={id} name={name} className="ed-input" type={secret && !shown ? "password" : "text"}
          value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)}
          // A key is not a password to remember or a word to correct.
          autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} data-1p-ignore data-lpignore="true"
          aria-invalid={error ? true : undefined} aria-describedby={`${id}-note`}
          {...(autoFocus ? { "data-autofocus": "" } : {})}
        />
        {secret ? (
          <button type="button" className="icon-button keys-reveal" aria-label={shown ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`} aria-pressed={shown} onClick={() => setShown(!shown)}>
            <EyeIcon off={shown} />
          </button>
        ) : null}
      </div>
      <p className={error ? "ed-error" : "ed-hint"} id={`${id}-note`} role={error ? "alert" : undefined}>{error ?? hint}</p>
    </div>
  );
}

type CardProps = {
  mode: Mode; account: Account;
  /** Open with the form showing, as the first card of the first visit is. */
  startOpen?: boolean; autoFocus?: boolean;
};

/**
  One account's keys: a form when there are none (or they are being replaced), and otherwise what is saved, by
  its last characters only. The server never sends a secret key back, so there is nothing here to reveal.
*/
export function KeysCard({ mode, account, startOpen, autoFocus }: CardProps) {
  const saved = account.keys?.[mode] ?? null;
  const fromEnv = account.env?.[mode] ?? false;
  const [view, setView] = useState<"closed" | "form" | "removing">(startOpen && !saved && !fromEnv ? "form" : "closed");
  const [values, setValues] = useState<KeyValues>(EMPTY_KEYS);
  const [errors, setErrors] = useState<Partial<Record<keyof KeyValues, string>>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const about = ABOUT[mode];
  const ids = useId();

  const set = (name: keyof KeyValues) => (value: string) => {
    setValues((v) => ({ ...v, [name]: value }));
    setErrors((e) => ({ ...e, [name]: undefined }));
    setProblem(null);
  };
  const close = () => { setView("closed"); setValues(EMPTY_KEYS); setErrors({}); setProblem(null); };

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const missing = missingFields(values, saved);
    if (Object.keys(missing).length) { setErrors(missing); return; }
    setBusy(true);
    try {
      const result = await merchantApi.saveKeys(mode, fieldsToSend(values));
      if (result.ok) { setAccount(result.account); close(); }
      else if (result.errors) setErrors(Object.fromEntries(result.errors.map((x) => [x.field, x.message])));
      else setProblem(result.message);
    } catch {
      setProblem("The keys could not be saved. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      setAccount(await merchantApi.removeKeys(mode));
      close();
    } catch {
      setProblem("The keys could not be removed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const connected = saved !== null || fromEnv;
  return (
    <section className="keys-card" data-mode={mode} data-connected={connected ? "" : undefined} aria-labelledby={`${ids}-title`}>
      <header className="keys-card-head">
        <span className="keys-mark" aria-hidden="true">{connected ? <CheckIcon /> : null}</span>
        <div className="keys-card-text">
          <h3 className="keys-card-title" id={`${ids}-title`}>{about.title}</h3>
          <p className="keys-card-about">
            {saved ? "Connected." : !fromEnv ? about.about
              : account.hosted ? "Using the shared demo account. No card is ever charged."
              : "Connected with the keys in this computer's .env file."}
          </p>
        </div>
        {view === "closed" ? (
          <button type="button" className={connected ? "button button-small" : "button button-small keys-add"} onClick={() => setView("form")}>
            {saved ? "Replace" : fromEnv ? (account.hosted ? "Use your own keys" : "Use other keys") : about.add}
          </button>
        ) : null}
      </header>

      {saved && view !== "form" ? (
        <dl className="keys-saved">
          <div><dt>Security key</dt><dd><span className="keys-dots" aria-hidden="true">••••••••</span><span className="visually-hidden">ending in </span>{saved.securityKeyEnding}</dd></div>
          <div><dt>Tokenization key</dt><dd title={saved.tokenizationKey}>{shortKey(saved.tokenizationKey)}</dd></div>
          {mode === "live" ? (
            <div><dt>v4 API key</dt><dd data-absent={saved.hasV4Key ? undefined : ""}>{saved.hasV4Key ? "Added" : "Not added, so no surcharging"}</dd></div>
          ) : null}
        </dl>
      ) : null}

      {view === "form" ? (
        <form className="keys-form" onSubmit={save} noValidate>
          <KeyField
            name="securityKey" label="Security key" secret autoFocus={autoFocus} value={values.securityKey} error={errors.securityKey} onChange={set("securityKey")}
            placeholder={saved ? `Ends in ${saved.securityKeyEnding}. Leave empty to keep it` : undefined}
            hint="Private. Stored encrypted and used only by the server to run payments."
          />
          <KeyField
            name="tokenizationKey" label="Tokenization key" value={values.tokenizationKey} error={errors.tokenizationKey} onChange={set("tokenizationKey")}
            placeholder={saved ? "Leave empty to keep the saved key" : undefined}
            hint="Public. The checkout page uses it to collect card details securely."
          />
          {/* Surcharging happens on live checkouts only, so the test account is never asked for this key. */}
          {mode === "live" ? (
            <KeyField
              name="v4Key" label="v4 API key" optional secret value={values.v4Key} error={errors.v4Key} onChange={set("v4Key")}
              placeholder={saved?.hasV4Key ? "Leave empty to keep the saved key" : undefined}
              hint="Private. Only needed if you want to offer surcharging."
            />
          ) : null}
          {problem ? <p className="keys-problem" role="alert">{problem}</p> : null}
          <div className="keys-actions">
            {saved || fromEnv || !startOpen ? <button type="button" className="button" disabled={busy} onClick={close}>Cancel</button> : null}
            <button type="submit" className={mode === "live" ? "button button-live" : "button button-primary keys-submit"} disabled={busy}>
              {busy ? "Checking with the gateway…" : saved ? "Save changes" : about.connect}
            </button>
          </div>
        </form>
      ) : null}

      {saved && view === "closed" ? (
        <button type="button" className="keys-remove" onClick={() => setView("removing")}>Remove these keys</button>
      ) : null}
      {view === "removing" ? (
        <div className="keys-confirm" role="alertdialog" aria-labelledby={`${ids}-confirm`}>
          <p id={`${ids}-confirm`}>
            {account.shared?.[mode]
              ? `Remove the ${mode} keys? Your ${mode} checkouts stay, and go back to ${account.hosted ? "the shared demo account" : "the keys in .env"}.`
              : `Remove the ${mode} keys? Your ${mode} checkouts stay, but they stop taking payments until you add keys again.`}
          </p>
          {problem ? <p className="keys-problem" role="alert">{problem}</p> : null}
          <div className="keys-actions">
            <button type="button" className="button button-small" disabled={busy} onClick={close}>Cancel</button>
            <button type="button" className="button button-small button-danger" disabled={busy} onClick={remove}>{busy ? "Removing…" : "Remove keys"}</button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

/** Where the keys are found, for someone who has not looked for them before. */
export function KeysHelp() {
  return (
    <p className="keys-help">
      <strong>Where to find them.</strong> Sign in to your NMI merchant portal and open Settings, then Security Keys. Test and live are
      separate accounts, each with its own keys.
    </p>
  );
}
