import { LinkField } from "../editor/AfterSection";
import { TextArea, TextField } from "../editor/controls";
import type { PortalEditor } from "./usePortalEditor";

/** "Content": what the portal says around the subscription, and the way back to the merchant's own site. */
export function PortalContentSection({ editor }: { editor: PortalEditor }) {
  const { content } = editor.config!;
  return (
    <div className="ed-stack">
      <TextField
        label="Headline" value={content.headline} maxLength={80} error={editor.errorFor("content.headline")}
        onChange={(v) => editor.update((d) => { d.content.headline = v; })}
      />
      <TextArea
        label="Description" value={content.description} maxLength={300} error={editor.errorFor("content.description")}
        onChange={(v) => editor.update((d) => { d.content.description = v; })}
      />
      <LinkField
        label="Link back to your site" placeholder="https://example.com/account" value={content.returnUrl}
        error={editor.errorFor("content.returnUrl")} hint="Optional. Shown on the page as a way back."
        onChange={(url) => editor.update((d) => { d.content.returnUrl = url; })}
      />
      {content.returnUrl ? (
        <TextField
          label="What the link says" placeholder="Back" value={content.returnLabel} maxLength={40}
          error={editor.errorFor("content.returnLabel")}
          onChange={(v) => editor.update((d) => { d.content.returnLabel = v; })}
        />
      ) : null}
    </div>
  );
}
