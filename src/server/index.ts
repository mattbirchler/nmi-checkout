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

mkdirSync("data", { recursive: true });
const deps = {
  db: createDb("data/checkout.sqlite"), gateway: createGateway(), surcharge: createSurchargeClient(), keysFor,
  // The builder answers only this machine unless this is set. See "Who can reach what" in the README.
  allowRemoteBuilder: process.env.ALLOW_REMOTE_BUILDER === "1",
  // Read on each request, so a network joined after the server started is found. `server` exists by then.
  lanOrigin: (): string | null => lanOrigin(networkInterfaces(), server.port ?? 0),
};

const seeded = seedOnce(deps.db);
if (seeded) console.log(`Added ${seeded} sample checkouts`);

// No `hostname`: the server listens on every interface, so a phone on the same network can open a checkout
// link. The builder's routes check the caller's address themselves (see `merchant` in app.ts).
const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  routes: {
    ...createRoutes(deps),
    "/api/*": () => Response.json({ error: "Not found" }, { status: 404 }),
    // The page shell is the same file for the builder and the checkout page, so it is open to every caller.
    "/*": index,
  },
  development: { hmr: true, console: true },
  error: serverError,
});

console.log(`NMI Checkout running at ${server.url}`);
if (deps.allowRemoteBuilder) console.log("ALLOW_REMOTE_BUILDER is set: the builder can be opened and changed by anyone who can reach this server.");
