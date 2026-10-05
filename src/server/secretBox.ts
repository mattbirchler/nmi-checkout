import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";

/**
  Encrypts what the database must hold but should not show: the gateway keys people save. AES-256-GCM under a
  key derived from the server's secret, so a copy of the database file alone gives up nothing. A sealed value
  is base64 of nonce, tag and ciphertext. `open` answers null for anything it did not seal with this secret.
*/
export function createSecretBox(secret: string) {
  const key = createHash("sha256").update(secret).digest();
  return {
    seal(text: string): string {
      const nonce = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, nonce);
      const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
      return Buffer.concat([nonce, cipher.getAuthTag(), body]).toString("base64");
    },
    open(sealed: string): string | null {
      try {
        const raw = Buffer.from(sealed, "base64");
        const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
        decipher.setAuthTag(raw.subarray(12, 28));
        return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
      } catch {
        return null;
      }
    },
  };
}
export type SecretBox = ReturnType<typeof createSecretBox>;

/**
  The secret for a server on someone's own computer, when none is set: made once and kept beside the database,
  readable by its owner only. A hosted server must be given its secret instead (see hosting.ts), so that the
  volume holding the database does not also hold the way to read it.
*/
export function localSecret(path: string): string {
  if (existsSync(path)) return readFileSync(path, "utf8").trim();
  const secret = randomBytes(32).toString("base64");
  writeFileSync(path, secret, { mode: 0o600 });
  chmodSync(path, 0o600);
  return secret;
}
