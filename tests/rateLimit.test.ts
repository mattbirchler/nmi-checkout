import { test, expect } from "bun:test";
import { createRateLimiter } from "../src/server/rateLimit";

test("allows up to the limit in a window, then refuses", () => {
  const limiter = createRateLimiter({ limit: 3, windowMs: 60_000, now: () => 0 });
  expect([1, 2, 3, 4, 5].map(() => limiter.allow("a"))).toEqual([true, true, true, false, false]);
});

test("the window slides: each allowed call frees its place a window later", () => {
  let now = 0;
  const limiter = createRateLimiter({ limit: 2, windowMs: 60_000, now: () => now });
  expect(limiter.allow("a")).toBe(true);
  now = 30_000;
  expect(limiter.allow("a")).toBe(true);
  expect(limiter.allow("a")).toBe(false);
  now = 59_999;
  expect(limiter.allow("a")).toBe(false);
  // The first call is now a full window old. The second is not.
  now = 60_000;
  expect(limiter.allow("a")).toBe(true);
  expect(limiter.allow("a")).toBe(false);
  now = 90_000;
  expect(limiter.allow("a")).toBe(true);
});

test("a refused call does not extend the wait", () => {
  let now = 0;
  const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, now: () => now });
  expect(limiter.allow("a")).toBe(true);
  for (now = 1_000; now < 60_000; now += 1_000) expect(limiter.allow("a")).toBe(false);
  now = 60_000;
  expect(limiter.allow("a")).toBe(true);
});

test("keys are counted apart", () => {
  const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, now: () => 0 });
  expect(limiter.allow("co_1|10.0.0.1")).toBe(true);
  expect(limiter.allow("co_1|10.0.0.2")).toBe(true);
  expect(limiter.allow("co_2|10.0.0.1")).toBe(true);
  expect(limiter.allow("co_1|10.0.0.1")).toBe(false);
});

test("idle keys are dropped, and the number of keys held is capped", () => {
  let now = 0;
  const limiter = createRateLimiter({ limit: 2, windowMs: 60_000, now: () => now, maxKeys: 100 });
  for (let i = 0; i < 50; i++) limiter.allow(`idle-${i}`);
  expect(limiter.size()).toBe(50);
  // A window later every one of them is idle. The next call sweeps them out.
  now = 60_000;
  limiter.allow("fresh");
  expect(limiter.size()).toBe(1);
  // A flood of new keys inside one window cannot grow the map past the cap.
  for (let i = 0; i < 1_000; i++) limiter.allow(`flood-${i}`);
  expect(limiter.size()).toBeLessThanOrEqual(100);
  // The newest keys are the ones kept, and they are still counted.
  expect(limiter.allow("flood-999")).toBe(true);
  expect(limiter.allow("flood-999")).toBe(false);
});
