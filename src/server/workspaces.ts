import { createHash, randomBytes } from "node:crypto";
import { LOCAL_WORKSPACE, newId, type Db } from "./db";
import type { Keys } from "./env";
import type { SecretBox } from "./secretBox";

export type Mode = "test" | "live";
type Stored = Partial<Record<Mode, Keys>>;
/**
  What the builder is told about a mode's saved keys: enough to recognise them, never enough to use them. The
  tokenization key is the one the checkout page hands to every customer, so it is shown whole.
*/
export type KeySummary = { securityKeyEnding: string; tokenizationKey: string; hasV4Key: boolean };

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const ending = (key: string) => key.slice(-4);

/**
  Workspaces: who owns which checkouts, and the gateway keys each one saved. A hosted workspace belongs to
  whoever holds its token (the browser's cookie); only the token's hash is stored. Keys are stored sealed and
  leave this module only as `keysFor` hands them to the server's own gateway calls.
*/
export function createWorkspaces(db: Db, box: SecretBox) {
  function stored(id: string): Stored {
    const row = db.getWorkspace(id);
    if (!row?.keys) return {};
    // Sealed under another secret (the server's was changed): the keys are gone and must be entered again.
    const text = box.open(row.keys);
    try { return text ? JSON.parse(text) : {}; } catch { return {}; }
  }

  return {
    /** A new hosted workspace and the token that opens it. The token is shown to nobody but its cookie. */
    create(): { id: string; token: string } {
      const id = newId("ws"), token = randomBytes(32).toString("base64url");
      db.insertWorkspace(id, hash(token));
      return { id, token };
    },
    /** The id of the workspace a cookie's token opens, or null. */
    byToken(token: string | null | undefined): string | null {
      return token ? db.getWorkspaceByTokenHash(hash(token))?.id ?? null : null;
    },
    keysFor(id: string, mode: Mode): Keys | null {
      return stored(id)[mode] ?? null;
    },
    summary(id: string, mode: Mode): KeySummary | null {
      const k = stored(id)[mode];
      return k ? { securityKeyEnding: ending(k.securityKey), tokenizationKey: k.tokenizationKey, hasV4Key: k.v4Key !== "" } : null;
    },
    /** Saves a mode's keys, or with null removes them. The local workspace is made the first time it saves. */
    setKeys(id: string, mode: Mode, keys: Keys | null) {
      if (id === LOCAL_WORKSPACE) db.insertWorkspace(id, null);
      const next = stored(id);
      if (keys) next[mode] = keys; else delete next[mode];
      db.setWorkspaceKeys(id, Object.keys(next).length ? box.seal(JSON.stringify(next)) : "");
    },
    /** Forgets the workspace: its keys and its checkouts. */
    remove(id: string) {
      db.deleteWorkspace(id);
    },
  };
}
export type Workspaces = ReturnType<typeof createWorkspaces>;
