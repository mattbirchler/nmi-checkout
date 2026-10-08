import { test, expect } from "bun:test";
import { linkSnippets } from "../src/web/merchant/portal/linkSnippets";

test("each snippet posts a subscription ID to the portal's links and reads the url back", () => {
  const s = linkSnippets("https://pay.example.com", "po_abc");
  for (const code of [s.curl, s.javascript, s.python]) {
    expect(code).toContain("https://pay.example.com/api/portals/po_abc/links");
    expect(code).toContain("subscriptionId");
    expect(code).not.toContain("—");
  }
  expect(s.curl).toStartWith("curl -X POST");
  expect(s.javascript).toContain("const { url } = await res.json();");
  expect(s.python).toContain('print(res.json()["url"])');
});
