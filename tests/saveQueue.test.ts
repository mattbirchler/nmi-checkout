import { test, expect } from "bun:test";
import type { CheckoutConfig } from "../src/shared/config";
import { createSaveQueue, type SaveResult, type SaveStatus } from "../src/web/merchant/saveQueue";

/** A clock the test moves by hand, so nothing here waits on real time. */
function fakeTimers() {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; run: () => void }>();
  return {
    set: (run: () => void, ms: number) => { const id = nextId++; timers.set(id, { at: now + ms, run }); return id; },
    clear: (id: number) => { timers.delete(id); },
    advance(ms: number) {
      now += ms;
      for (const [id, t] of [...timers]) if (t.at <= now && timers.delete(id)) t.run();
    },
    get waiting() { return timers.size; },
  };
}

/** Lets promise callbacks that are already due run. */
const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

const config = (name: string) => ({ name }) as CheckoutConfig;
const OK: SaveResult = { ok: true };

/** A queue whose saves stay in flight until the test answers them. */
function harness(opts: { retryMs?: number[] } = {}) {
  const timers = fakeTimers();
  const saves: { name: string; finish: (r: SaveResult) => void; fail: (e: Error) => void }[] = [];
  const states: SaveStatus[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const queue = createSaveQueue(
    (c) => new Promise<SaveResult>((resolve, reject) => {
      maxInFlight = Math.max(maxInFlight, ++inFlight);
      saves.push({
        name: c.name,
        finish: (r) => { inFlight--; resolve(r); },
        fail: (e) => { inFlight--; reject(e); },
      });
    }),
    { delayMs: 400, onStatus: (s) => states.push(s), timers, ...opts },
  );
  return {
    queue, timers, saves, states,
    names: () => saves.map((s) => s.name),
    seen: () => states.map((s) => s.state),
    last: () => states.at(-1)!,
    maxInFlight: () => maxInFlight,
  };
}

test("several pushes inside the delay make one save with the latest config", async () => {
  const h = harness();
  h.queue.push(config("a"));
  h.timers.advance(300);
  h.queue.push(config("ab"));
  h.timers.advance(300);
  h.queue.push(config("abc"));
  expect(h.saves).toHaveLength(0);

  h.timers.advance(399);
  expect(h.saves).toHaveLength(0);
  h.timers.advance(1);
  expect(h.names()).toEqual(["abc"]);

  h.saves[0]!.finish(OK);
  await settle();
  h.timers.advance(5_000);
  expect(h.names()).toEqual(["abc"]);
});

test("a push during a save waits, then one more save runs with the latest config", async () => {
  const h = harness();
  h.queue.push(config("first"));
  h.timers.advance(400);
  expect(h.names()).toEqual(["first"]);

  h.queue.push(config("second"));
  h.queue.push(config("third"));
  h.timers.advance(5_000);
  expect(h.names()).toEqual(["first"]);

  h.saves[0]!.finish(OK);
  await settle();
  expect(h.names()).toEqual(["first", "third"]);

  h.saves[1]!.finish(OK);
  await settle();
  h.timers.advance(5_000);
  expect(h.names()).toEqual(["first", "third"]);
  expect(h.maxInFlight()).toBe(1);
});

test("the status goes unsaved, saving, saved", async () => {
  const h = harness();
  h.queue.push(config("a"));
  expect(h.last()).toEqual({ state: "unsaved", errors: [] });
  h.timers.advance(400);
  expect(h.last().state).toBe("saving");
  h.saves[0]!.finish(OK);
  await settle();
  expect(h.seen()).toEqual(["unsaved", "saving", "saved"]);
});

test("a push during a save keeps the status at saving until the follow-up save finishes", async () => {
  const h = harness();
  h.queue.push(config("a"));
  h.timers.advance(400);
  h.queue.push(config("b"));
  expect(h.last().state).toBe("saving");

  h.saves[0]!.finish(OK);
  await settle();
  expect(h.last().state).toBe("saving");
  expect(h.seen()).not.toContain("saved");

  h.saves[1]!.finish(OK);
  await settle();
  expect(h.last().state).toBe("saved");
});

test("a rejected config sets invalid with the errors, and the next push saves again", async () => {
  const h = harness();
  const errors = [{ field: "charge.amount", message: "Number must be greater than or equal to 1" }];
  h.queue.push(config("bad"));
  h.timers.advance(400);
  h.saves[0]!.finish({ ok: false, errors });
  await settle();
  expect(h.last()).toEqual({ state: "invalid", errors });

  // Nothing retries a config the server refused.
  h.timers.advance(60_000);
  expect(h.saves).toHaveLength(1);

  h.queue.push(config("good"));
  expect(h.last()).toEqual({ state: "unsaved", errors: [] });
  h.timers.advance(400);
  expect(h.names()).toEqual(["bad", "good"]);
  h.saves[1]!.finish(OK);
  await settle();
  expect(h.last()).toEqual({ state: "saved", errors: [] });
});

test("a config pushed while a rejected one was in flight is saved straight after", async () => {
  const h = harness();
  h.queue.push(config("bad"));
  h.timers.advance(400);
  h.queue.push(config("fixed"));
  h.saves[0]!.finish({ ok: false, errors: [{ field: "name", message: "Required" }] });
  await settle();
  expect(h.names()).toEqual(["bad", "fixed"]);
  expect(h.last().state).toBe("saving");
});

test("a network failure sets offline and the next push retries", async () => {
  const h = harness();
  h.queue.push(config("a"));
  h.timers.advance(400);
  h.saves[0]!.finish({ ok: false, network: true });
  await settle();
  expect(h.last()).toEqual({ state: "offline", errors: [] });

  h.queue.push(config("ab"));
  h.timers.advance(400);
  expect(h.names()).toEqual(["a", "ab"]);
  h.saves[1]!.finish(OK);
  await settle();
  expect(h.last().state).toBe("saved");
});

test("a save that throws counts as a network failure", async () => {
  const h = harness();
  h.queue.push(config("a"));
  h.timers.advance(400);
  h.saves[0]!.fail(new Error("Failed to fetch"));
  await settle();
  expect(h.last().state).toBe("offline");
});

test("the config that failed to send is kept, so flush sends it again", async () => {
  const h = harness();
  h.queue.push(config("a"));
  h.timers.advance(400);
  h.saves[0]!.finish({ ok: false, network: true });
  await settle();

  const flushed = h.queue.flush();
  expect(h.names()).toEqual(["a", "a"]);
  h.saves[1]!.finish(OK);
  await flushed;
  expect(h.last().state).toBe("saved");
});

test("with retryMs set, a failed save is sent again without another push", async () => {
  const h = harness({ retryMs: [3_000] });
  h.queue.push(config("a"));
  h.timers.advance(400);
  h.saves[0]!.finish({ ok: false, network: true });
  await settle();
  expect(h.last().state).toBe("offline");

  h.timers.advance(2_999);
  expect(h.saves).toHaveLength(1);
  h.timers.advance(1);
  expect(h.names()).toEqual(["a", "a"]);
  // The retry is quiet: the status stays offline until a save gets through.
  expect(h.last().state).toBe("offline");

  h.saves[1]!.finish({ ok: false, network: true });
  await settle();
  h.timers.advance(3_000);
  expect(h.saves).toHaveLength(3);
  h.saves[2]!.finish(OK);
  await settle();
  expect(h.last().state).toBe("saved");
  expect(h.timers.waiting).toBe(0);
});

test("flush saves a pending config at once", async () => {
  const h = harness();
  h.queue.push(config("a"));
  const flushed = h.queue.flush();
  expect(h.names()).toEqual(["a"]);
  expect(h.timers.waiting).toBe(0);
  h.saves[0]!.finish(OK);
  await flushed;
  expect(h.last().state).toBe("saved");
});

test("flush waits for the save in flight and the one queued behind it", async () => {
  const h = harness();
  h.queue.push(config("a"));
  h.timers.advance(400);
  h.queue.push(config("b"));

  let done = false;
  const flushed = h.queue.flush().then(() => { done = true; });
  expect(h.names()).toEqual(["a"]);

  h.saves[0]!.finish(OK);
  await settle();
  expect(done).toBe(false);
  expect(h.names()).toEqual(["a", "b"]);

  h.saves[1]!.finish(OK);
  await flushed;
  expect(done).toBe(true);
  expect(h.maxInFlight()).toBe(1);
});

test("flush with nothing to save resolves and saves nothing", async () => {
  const h = harness();
  await h.queue.flush();
  expect(h.saves).toHaveLength(0);
  expect(h.states).toHaveLength(0);
});

test("dispose cancels the timer and makes later pushes do nothing", async () => {
  const h = harness();
  h.queue.push(config("a"));
  h.queue.dispose();
  expect(h.timers.waiting).toBe(0);
  h.timers.advance(5_000);

  const before = h.states.length;
  h.queue.push(config("b"));
  h.timers.advance(5_000);
  await h.queue.flush();
  expect(h.saves).toHaveLength(0);
  expect(h.states).toHaveLength(before);
});

test("a save that finishes after dispose reports nothing and starts nothing", async () => {
  const h = harness({ retryMs: [3_000] });
  h.queue.push(config("a"));
  h.timers.advance(400);
  h.queue.push(config("b"));
  h.queue.dispose();
  const before = h.states.length;

  h.saves[0]!.finish({ ok: false, network: true });
  await settle();
  h.timers.advance(10_000);
  expect(h.saves).toHaveLength(1);
  expect(h.states).toHaveLength(before);
});

test("without injected timers it runs on the real clock", async () => {
  const saved: string[] = [];
  const states: string[] = [];
  const queue = createSaveQueue(async (c) => { saved.push(c.name); return OK; }, { delayMs: 5, onStatus: (s) => states.push(s.state) });
  queue.push(config("a"));
  queue.push(config("ab"));
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(saved).toEqual(["ab"]);
  expect(states).toEqual(["unsaved", "unsaved", "saving", "saved"]);
  queue.dispose();
});

const BACKOFF = [4_000, 8_000, 16_000, 30_000];
const GONE: SaveResult = { ok: false, gone: true };
const SERVER: SaveResult = { ok: false, server: true };
const NETWORK: SaveResult = { ok: false, network: true };

test("a checkout that is gone stops the queue for good", async () => {
  const h = harness({ retryMs: BACKOFF });
  h.queue.push(config("a"));
  h.timers.advance(400);
  h.saves[0]!.finish(GONE);
  await settle();
  expect(h.last()).toEqual({ state: "gone", errors: [] });
  expect(h.timers.waiting).toBe(0);

  h.timers.advance(120_000);
  expect(h.saves).toHaveLength(1);

  const before = h.states.length;
  h.queue.push(config("b"));
  expect(h.timers.waiting).toBe(0);
  h.timers.advance(120_000);
  await h.queue.flush();
  expect(h.saves).toHaveLength(1);
  expect(h.states).toHaveLength(before);
});

test("a config pushed while the save that found the checkout gone was in flight is not sent", async () => {
  const h = harness({ retryMs: BACKOFF });
  h.queue.push(config("a"));
  h.timers.advance(400);
  h.queue.push(config("b"));
  h.saves[0]!.finish(GONE);
  await settle();
  h.timers.advance(120_000);
  expect(h.names()).toEqual(["a"]);
  expect(h.last().state).toBe("gone");
});

for (const [what, failure, state] of [["a server failure", SERVER, "error"], ["a network failure", NETWORK, "offline"]] as const) {
  test(`${what} retries at 4s, 8s, 16s, then every 30s, and recovers`, async () => {
    const h = harness({ retryMs: BACKOFF });
    h.queue.push(config("a"));
    h.timers.advance(400);
    h.saves[0]!.finish(failure);
    await settle();
    expect(h.last()).toEqual({ state, errors: [] });

    let sent = 1;
    for (const wait of [4_000, 8_000, 16_000, 30_000, 30_000]) {
      h.timers.advance(wait - 1);
      expect(h.saves).toHaveLength(sent);
      h.timers.advance(1);
      expect(h.saves).toHaveLength(++sent);
      // A retry is quiet: the status holds until a save gets through.
      expect(h.last().state).toBe(state);
      h.saves[sent - 1]!.finish(failure);
      await settle();
      expect(h.last().state).toBe(state);
    }

    h.timers.advance(30_000);
    expect(h.names()).toEqual(Array(7).fill("a"));
    h.saves[6]!.finish(OK);
    await settle();
    expect(h.last()).toEqual({ state: "saved", errors: [] });
    expect(h.timers.waiting).toBe(0);
  });
}

test("the backoff starts over after a save gets through", async () => {
  const h = harness({ retryMs: BACKOFF });
  h.queue.push(config("a"));
  h.timers.advance(400);
  h.saves[0]!.finish(SERVER);
  await settle();
  h.timers.advance(4_000);
  h.saves[1]!.finish(SERVER);
  await settle();
  h.timers.advance(8_000);
  h.saves[2]!.finish(OK);
  await settle();
  expect(h.last().state).toBe("saved");

  h.queue.push(config("b"));
  h.timers.advance(400);
  h.saves[3]!.finish(SERVER);
  await settle();
  h.timers.advance(3_999);
  expect(h.saves).toHaveLength(4);
  h.timers.advance(1);
  expect(h.names()).toEqual(["a", "a", "a", "b", "b"]);
});

test("a push while backing off does not wait for the retry", async () => {
  const h = harness({ retryMs: BACKOFF });
  h.queue.push(config("a"));
  h.timers.advance(400);
  h.saves[0]!.finish(SERVER);
  await settle();
  h.timers.advance(4_000);
  h.saves[1]!.finish(SERVER);
  await settle();

  // The next retry is 8s away. A push goes out after the usual delay instead.
  h.queue.push(config("b"));
  expect(h.last().state).toBe("unsaved");
  h.timers.advance(400);
  expect(h.names()).toEqual(["a", "a", "b"]);
  expect(h.timers.waiting).toBe(0);
});
