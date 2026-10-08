import { createHash, randomBytes } from "node:crypto";
import { newId, type Db, type LinkRow } from "./db";
import type { SecretBox } from "./secretBox";

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

/**
  The private links subscribers manage their subscriptions through. A link is opened by its token, and only
  the token's hash is stored, the way a workspace's cookie is. The one exception is a link a checkout made at
  payment: its receipt has to show the link each time it is opened, so that token is also kept sealed.
*/
export function createLinks(db: Db, box: SecretBox, now: () => number = Date.now) {
  return {
    create(portalId: string, subscriptionId: string, opts: { expiresIn?: number; paymentId?: string } = {}) {
      const id = newId("ml"), token = randomBytes(32).toString("base64url");
      const expiresAt = opts.expiresIn ? new Date(now() + opts.expiresIn * 1000).toISOString() : null;
      db.insertLink({
        id, tokenHash: hash(token), portalId, subscriptionId, createdAt: new Date(now()).toISOString(), expiresAt,
        paymentId: opts.paymentId ?? null, sealedToken: opts.paymentId ? box.seal(token) : null,
      });
      return { id, token, expiresAt };
    },
    /** The link a token opens, or null for one that is unknown, revoked or past its expiry. The caller answers all three alike. */
    open(token: string): LinkRow | null {
      if (!token) return null;
      const link = db.getLinkByHash(hash(token));
      if (!link || link.revokedAt) return null;
      if (link.expiresAt && Date.parse(link.expiresAt) <= now()) return null;
      return link;
    },
    /** The token of the link made when this payment started a subscription, for its receipt. Null once the link would no longer open anything. */
    tokenFor(paymentId: string): string | null {
      const link = db.getLinkByPayment(paymentId);
      if (!link?.sealedToken || link.revokedAt || !db.getPortal(link.portalId)) return null;
      return box.open(link.sealedToken);
    },
  };
}
export type Links = ReturnType<typeof createLinks>;
