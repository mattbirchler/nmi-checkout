import { test, expect } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PayButton } from "../src/web/checkout/PayButton";

const face = (state: "ready" | "processing" | "success") => {
  const html = renderToStaticMarkup(<PayButton state={state} label="Pay $48.00" />);
  return html.slice(html.indexOf("<button"), html.indexOf("</button>"));
};

test("the pay button says something in every state: it is never an empty face", () => {
  expect(face("ready")).toContain(">Pay $48.00</span>");
  expect(face("processing")).toContain(">Processing</span>");
  expect(face("success")).toContain(">Paid</span>");
});

test("each state has its own mark beside the words", () => {
  expect(face("ready")).toContain("pay-button-icon");
  expect(face("processing")).toContain("pay-button-spinner");
  expect(face("success")).toContain("pay-button-check");
});
