type Env = Record<string, string | undefined>;

export type Hosting = {
  /** The origin people reach a hosted server at, or null for a server on someone's own computer. */
  origin: string | null;
  /** Where the database lives. On a host this must be a volume, or every deploy starts empty. */
  dataDir: string;
  /** The header in which the host's proxy names the caller, or null to use the connection's own address. */
  clientIpHeader: string | null;
  /** The secret that seals saved keys, when one is set. A local server without one makes its own. */
  secret: string | null;
  /** Why the server must not start, or null. */
  error: string | null;
  warnings: string[];
};

const MIN_SECRET = 32;

/**
  Reads from the environment whether this server is hosted, and what it needs when it is. A server is hosted
  when it is told its public address: PUBLIC_URL, or the domain Railway gives a service. Railway's volume path
  is used for the data without being asked. A hosted server lends the test account in its environment to
  every visitor and ignores the live one. It must be given KEYS_SECRET, so that the volume
  holding people's sealed keys does not also hold the secret that opens them.
*/
export function readHosting(env: Env = process.env): Hosting {
  const warnings: string[] = [];
  let origin: string | null = null, error: string | null = null;
  const address = env.PUBLIC_URL || (env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : "");
  if (address) {
    try { origin = new URL(address).origin; } catch { error = "PUBLIC_URL is not a web address. Set it to the address people open, such as https://checkout.example.com"; }
  }
  const secret = env.KEYS_SECRET || null;
  if (origin && (!secret || secret.length < MIN_SECRET))
    error ??= `A hosted server needs KEYS_SECRET: at least ${MIN_SECRET} random characters, used to encrypt the API keys people save. Make one with: openssl rand -base64 48`;
  const dataDir = env.DATA_DIR || env.RAILWAY_VOLUME_MOUNT_PATH || "data";
  if (origin && !env.DATA_DIR && !env.RAILWAY_VOLUME_MOUNT_PATH)
    warnings.push("No volume is attached, so saved keys and checkouts will be lost on the next deploy. Attach a volume, or set DATA_DIR to a folder that persists.");
  // The test account in the environment is lent to every visitor. The live one never is.
  if (origin && env.LIVE_API)
    warnings.push("The live gateway keys in this server's environment are ignored when hosted. A visitor who wants live payments adds their own in the builder.");
  // Railway's edge is the only way in to a service and sets this header itself. Anywhere else it must be named.
  const clientIpHeader = origin ? (env.CLIENT_IP_HEADER || (env.RAILWAY_PUBLIC_DOMAIN ? "x-real-ip" : "")).toLowerCase() || null : null;
  if (origin && !clientIpHeader)
    warnings.push("CLIENT_IP_HEADER is not set, so callers are told apart by their connection. Behind a proxy that is one address for everyone: set it to the header your proxy puts the caller's address in.");
  return { origin, dataDir, clientIpHeader, secret, error, warnings };
}
