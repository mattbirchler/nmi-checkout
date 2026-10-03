import { test, expect } from "bun:test";
import { startTestServer } from "./helpers";

test("health route responds", async () => {
  const s = startTestServer();
  const res = await fetch(`${s.url}/api/health`);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
  s.stop();
});
