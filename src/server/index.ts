import { mkdirSync } from "node:fs";
import { networkInterfaces } from "node:os";
import index from "../web/index.html";
import { createRoutes, serverError } from "./app";
import { createDb } from "./db";
import { createGateway } from "./gateway";
import { keysFor } from "./env";
import { createSurchargeClient } from "./surcharge";
import { seedOnce } from "./seed";
import { lanOrigin } from "./lanOrigin";
import { join } from "node:path";
import { readHosting } from "./hosting";
import { createSecretBox, localSecret } from "./secretBox";
import { createWorkspaces } from "./workspaces";

const hosting = readHosting();
if (hosting.error) {
  console.error(hosting.error);
  process.exit(1);
}
for (const warning of hosting.warnings) console.warn(warning);
const hosted = hosting.origin ? { origin: hosting.origin, clientIpHeader: hosting.clientIpHeader } : undefined;

mkdirSync(hosting.dataDir, { recursive: true });
// One box for everything the server seals: saved keys, and the link a receipt shows.
const box = createSecretBox(hosting.secret ?? localSecret(join(hosting.dataDir, "keys.secret")));
const db = createDb(join(hosting.dataDir, "checkout.sqlite"));
const deps = {
  db, gateway: createGateway(), surcharge: createSurchargeClient(), keysFor, hosted,
  workspaces: createWorkspaces(db, box), secretBox: box,
  // The builder answers only this machine unless this is set. See "Who can reach what" in the README.
  allowRemoteBuilder: process.env.ALLOW_REMOTE_BUILDER === "1",
  // Read on each request, so a network joined after the server started is found. `server` exists by then.
  lanOrigin: (): string | null => lanOrigin(networkInterfaces(), server.port ?? 0),
};

// A local server starts with samples. A hosted one gives them to each workspace as it is made.
const seeded = hosted ? 0 : seedOnce(deps.db);
if (seeded) console.log(`Added ${seeded} sample checkouts`);

// No `hostname`: the server listens on every interface, so a phone on the same network can open a checkout
// link. The builder's routes check the caller's address themselves (see `workspaceOf` in app.ts).
const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  // The largest thing a request carries is a checkout with an inline logo.
  maxRequestBodySize: 2 * 1024 * 1024,
  routes: {
    ...createRoutes(deps),
    "/api/*": () => Response.json({ error: "Not found" }, { status: 404 }),
    // The page shell is the same file for the builder and the checkout page, so it is open to every caller.
    "/*": index,
  },
  development: hosted || process.env.NODE_ENV === "production" ? false : { hmr: true, console: true },
  error: serverError,
});

console.log(`NMI Checkout running at ${hosted?.origin ?? server.url}`);
if (hosted) console.log(keysFor("test")
  ? "Hosted: each visitor has their own checkouts and starts on the shared test account."
  : "Hosted: each visitor has their own checkouts and adds their own API keys.");
else if (deps.allowRemoteBuilder) console.log("ALLOW_REMOTE_BUILDER is set: the builder can be opened and changed by anyone who can reach this server.");

// A host stops the server with SIGTERM each time it replaces it with a newer one. Leaving on purpose, with a
// clean exit, is what tells the host this was a stop and not a crash.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    void server.stop().finally(() => process.exit(0));
  });
}
