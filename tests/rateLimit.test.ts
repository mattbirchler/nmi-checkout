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
  // The keys already held are still counted. A key that did not fit is refused, not let through uncounted.
  expect(limiter.allow("flood-0")).toBe(true);
  expect(limiter.allow("flood-0")).toBe(false);
  expect(limiter.allow("flood-999")).toBe(false);
});

test("a flood of other keys cannot push a limited key out and reset its count", () => {
  let now = 0;
  const limiter = createRateLimiter({ limit: 2, windowMs: 60_000, now: () => now, maxKeys: 100 });
  expect(limiter.allow("co_1|10.0.0.1")).toBe(true);
  expect(limiter.allow("co_1|10.0.0.1")).toBe(true);
  expect(limiter.allow("co_1|10.0.0.1")).toBe(false);
  for (let i = 0; i < 5_000; i++) limiter.allow(`other-${i}|10.0.0.1`);
  expect(limiter.size()).toBeLessThanOrEqual(100);
  expect(limiter.allow("co_1|10.0.0.1")).toBe(false);
  // When the window has passed, the held keys are swept and new ones fit again.
  now = 60_001;
  expect(limiter.allow("co_1|10.0.0.1")).toBe(true);
  expect(limiter.allow("other-4999|10.0.0.1")).toBe(true);
});
