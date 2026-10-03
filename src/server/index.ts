import { mkdirSync } from "node:fs";
import index from "../web/index.html";
import { createRoutes } from "./app";
import { createDb } from "./db";
import { createGateway } from "./gateway";
import { keysFor } from "./env";
import { createSurchargeClient } from "./surcharge";
import { seedOnce } from "./seed";

mkdirSync("data", { recursive: true });
const deps = { db: createDb("data/checkout.sqlite"), gateway: createGateway(), surcharge: createSurchargeClient(), keysFor };

const seeded = seedOnce(deps.db);
if (seeded) console.log(`Added ${seeded} sample checkouts`);

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  routes: {
    ...createRoutes(deps),
    "/api/*": () => Response.json({ error: "Not found" }, { status: 404 }),
    "/*": index,
  },
  development: { hmr: true, console: true },
});

console.log(`NMI Checkout running at ${server.url}`);
