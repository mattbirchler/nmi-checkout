import index from "../web/index.html";
import { createRoutes } from "./app";

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  routes: {
    ...createRoutes({} as never),
    "/api/*": () => Response.json({ error: "Not found" }, { status: 404 }),
    "/*": index,
  },
  development: { hmr: true, console: true },
});

console.log(`NMI Checkout running at ${server.url}`);
