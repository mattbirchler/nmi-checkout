import { test, expect } from "bun:test";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSecretBox, localSecret } from "../src/server/secretBox";

test("a sealed value opens to what was sealed, and does not contain it", () => {
  const box = createSecretBox("a secret");
  const sealed = box.seal("stub-security-key-9f3");
  expect(sealed).not.toContain("stub-security-key");
  expect(Buffer.from(sealed, "base64").toString("latin1")).not.toContain("stub-security-key");
  expect(box.open(sealed)).toBe("stub-security-key-9f3");
});

test("the same text seals differently each time", () => {
  const box = createSecretBox("a secret");
  expect(box.seal("same")).not.toBe(box.seal("same"));
});

test("another secret, a changed value and nonsense all open to null", () => {
  const sealed = createSecretBox("a secret").seal("text");
  expect(createSecretBox("another secret").open(sealed)).toBeNull();
  const raw = Buffer.from(sealed, "base64");
  raw[raw.length - 1]! ^= 1;
  expect(createSecretBox("a secret").open(raw.toString("base64"))).toBeNull();
  expect(createSecretBox("a secret").open("")).toBeNull();
  expect(createSecretBox("a secret").open("not sealed")).toBeNull();
});

test("the local secret is made once, kept, and readable by its owner only", () => {
  const path = join(mkdtempSync(join(tmpdir(), "nmi-secret-")), "keys.secret");
  const first = localSecret(path);
  expect(first.length).toBeGreaterThanOrEqual(40);
  expect(localSecret(path)).toBe(first);
  expect(statSync(path).mode & 0o777).toBe(0o600);
});
