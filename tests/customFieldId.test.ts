import { test, expect } from "bun:test";
import { customFieldId } from "../src/web/merchant/customFieldId";

const VALID = /^[a-z0-9_]{1,40}$/;

test("an id is the label in lower case with underscores", () => {
  expect(customFieldId("PO number", [])).toBe("po_number");
  expect(customFieldId("  Gift message? ", [])).toBe("gift_message");
  expect(customFieldId("T-shirt size (adult)", [])).toBe("t_shirt_size_adult");
  expect(customFieldId("Café order #2", [])).toBe("cafe_order_2");
});

test("a label with nothing usable in it still gets an id", () => {
  expect(customFieldId("", [])).toBe("field");
  expect(customFieldId("???", [])).toBe("field");
  expect(customFieldId("日本語", [])).toBe("field");
});

test("a taken id gets the next free number", () => {
  expect(customFieldId("PO number", ["po_number"])).toBe("po_number_2");
  expect(customFieldId("PO number", ["po_number", "po_number_2", "po_number_3"])).toBe("po_number_4");
  expect(customFieldId("", ["field"])).toBe("field_2");
});

test("a long label is cut to fit, with room for the number", () => {
  const label = "Please tell us anything else we should know about your order";
  const first = customFieldId(label, []);
  expect(first).toMatch(VALID);
  expect(first).toHaveLength(40);
  expect(first.endsWith("_")).toBe(false);
  const second = customFieldId(label, [first]);
  expect(second).toMatch(VALID);
  expect(second).not.toBe(first);
  expect(second.endsWith("_2")).toBe(true);
});
