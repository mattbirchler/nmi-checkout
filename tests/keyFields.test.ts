import { test, expect } from "bun:test";
import { EMPTY_KEYS, fieldsToSend, missingFields, shortKey } from "../src/web/merchant/keys/keyFields";

const SAVED = { securityKeyEnding: "1111", tokenizationKey: "tok", hasV4Key: false };

test("only fields that hold something are sent, trimmed", () => {
  expect(fieldsToSend({ securityKey: "  abc\n", tokenizationKey: "", v4Key: "   " })).toEqual({ securityKey: "abc" });
  expect(fieldsToSend(EMPTY_KEYS)).toEqual({});
});

test("a first save needs the security and tokenization keys, and the v4 key never", () => {
  expect(missingFields(EMPTY_KEYS, null)).toEqual({ securityKey: "Enter the security key", tokenizationKey: "Enter the tokenization key" });
  expect(missingFields({ securityKey: "a", tokenizationKey: " ", v4Key: "" }, null)).toEqual({ tokenizationKey: "Enter the tokenization key" });
  expect(missingFields({ securityKey: "a", tokenizationKey: "b", v4Key: "" }, null)).toEqual({});
});

test("with keys saved, empty fields keep them", () => {
  expect(missingFields(EMPTY_KEYS, SAVED)).toEqual({});
});

test("a long key is cut to its ends and a short one is left alone", () => {
  expect(shortKey("abcdef-123456-ghijkl-789012")).toBe("abcdef…789012");
  expect(shortKey("pk_test")).toBe("pk_test");
});
