import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { CopyButton } from "../src/web/merchant/dev/CodeBlock";

test("a copy button holds all three of its labels, so it keeps its width whichever one shows", () => {
  const html = renderToStaticMarkup(<CopyButton text="x" label="Copy" className="dev-copy" />);
  const labels = [...html.matchAll(/<span class="dev-copy-label"( aria-hidden="(true|false)")?>(?:<svg.*?<\/svg>)([^<]+)<\/span>/g)]
    .map((m) => [m[3], m[2] === "true"]);
  expect(labels).toEqual([["Copy", false], ["Copied", true], ["Couldn&#x27;t copy", true]]);
});
