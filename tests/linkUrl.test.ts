import { test, expect } from "bun:test";
import { completeLinkUrl } from "../src/web/merchant/linkUrl";

test("an address typed without a scheme gets https://", () => {
  expect(completeLinkUrl("example.com/terms")).toBe("https://example.com/terms");
  expect(completeLinkUrl("  www.example.com ")).toBe("https://www.example.com");
});

test("an address that already has a scheme is only trimmed", () => {
  expect(completeLinkUrl(" https://example.com/terms ")).toBe("https://example.com/terms");
  expect(completeLinkUrl("http://example.com")).toBe("http://example.com");
});

test("anything that is not a web address is left for validation to refuse", () => {
  for (const text of ["javascript:alert(1)", "data:text/html,x", "mailto:a@example.com", "terms", "", "see example.com"])
    expect(completeLinkUrl(text)).toBe(text.trim());
});
