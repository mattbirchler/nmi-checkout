import { test, expect } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { LoadFailed, Unavailable } from "../src/web/checkout/Unavailable";

test("a checkout that could not be loaded says so and offers another try", () => {
  const html = renderToStaticMarkup(<LoadFailed onRetry={() => {}} />);
  expect(html).toContain("Couldn&#x27;t load this page");
  expect(html).toContain("Check your connection and try again.");
  expect(html).toMatch(/<button type="button"[^>]*>Try again<\/button>/);
  expect(html).not.toContain("isn&#x27;t available");
});

test("a checkout that is not there keeps its own page, with nothing to retry", () => {
  const html = renderToStaticMarkup(<Unavailable />);
  expect(html).toContain("This checkout isn&#x27;t available");
  expect(html).not.toContain("<button");
});
