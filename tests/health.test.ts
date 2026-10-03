import { test, expect } from "bun:test";
import { createRoutes } from "../src/server/app";

test("health route responds", async () => {
  const server = Bun.serve({ port: 0, routes: createRoutes({} as never) });
  const res = await fetch(`${server.url}api/health`);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
  server.stop(true);
});
