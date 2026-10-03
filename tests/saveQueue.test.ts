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
function harness(opts: { retryMs?: number } = {}) {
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
  const h = harness({ retryMs: 3_000 });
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
  const h = harness({ retryMs: 3_000 });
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
