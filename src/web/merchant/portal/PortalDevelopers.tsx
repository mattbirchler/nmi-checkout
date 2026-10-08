import { useId, useState } from "react";
import { CodeBlock } from "../dev/CodeBlock";
import type { Language } from "../dev/highlight";
import { linkSnippets } from "./linkSnippets";

const LANGUAGES: { key: "curl" | "javascript" | "python"; label: string; language: Language }[] = [
  { key: "curl", label: "curl", language: "shell" },
  { key: "javascript", label: "JavaScript", language: "javascript" },
  { key: "python", label: "Python", language: "python" },
];

/** The Developers tab: the one call that turns a subscription ID into that subscriber's link. */
export function PortalDevelopers({ portalId }: { portalId: string }) {
  const [chosen, setChosen] = useState<(typeof LANGUAGES)[number]["key"]>("curl");
  const ids = useId();
  const snippets = linkSnippets(location.origin, portalId);
  const lang = LANGUAGES.find((l) => l.key === chosen)!;
  const response = `{\n  "id": "ml_8sK2…",\n  "url": "${location.origin}/m/3fQ…",\n  "expiresAt": null\n}`;
  return (
    <div className="dev">
      <p className="dev-lead">
        Ask for a link with a subscription ID from your gateway account. The answer's url is that subscriber's private page.
      </p>
      <CodeBlock
        code={snippets[chosen]} language={lang.language} label={`Request in ${lang.label}`} panelId={`${ids}-code`}
        header={(
          <div className="dev-langs" role="tablist" aria-label="Language">
            {LANGUAGES.map((l) => (
              <button
                key={l.key} type="button" role="tab" className="dev-lang" data-language={l.key}
                aria-selected={l.key === chosen} aria-controls={`${ids}-code`} onClick={() => setChosen(l.key)}
              >
                {l.label}
              </button>
            ))}
          </div>
        )}
      />
      <section className="dev-section" aria-labelledby={`${ids}-answer`}>
        <h2 className="dev-heading" id={`${ids}-answer`}>What comes back</h2>
        <p className="dev-text">A 201 with the link. It is shown this once: only a hash of it is kept, so store it or ask again.</p>
        <CodeBlock code={response} language="json" label="Response" size="response" header={<span className="dev-code-title">Response</span>} />
        <p className="dev-text">A 422 means the account has no subscription with that ID.</p>
      </section>
      <section className="dev-section" aria-labelledby={`${ids}-options`}>
        <h2 className="dev-heading" id={`${ids}-options`}>Options</h2>
        <p className="dev-text">
          Add expiresIn, in seconds (from a minute to a year), for a link that stops working. Without it a link lasts until you revoke it.
        </p>
        <p className="dev-text">
          These requests run with this browser's session, so they work from this page but not from your own server yet. API tokens are not built.
        </p>
      </section>
    </div>
  );
}
