import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ScreenWatcher } from "../src/watch.ts";
import { handleCmd } from "../src/allowlist.ts";
import type { Hc, HcTerminalRecord } from "../src/hc.ts";
import type { Clock } from "../src/status.ts";
import type { CmdFrame } from "../../shared/protocol.ts";

const flush = async () => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
};

function fakeClock() {
  let t = 0;
  let next = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const clock: Clock & { advance(ms: number): Promise<void>; pending(): number } = {
    now: () => t,
    setTimeout: (fn, ms) => {
      timers.set(++next, { at: t + ms, fn });
      return next;
    },
    clearTimeout: (h) => void timers.delete(h as number),
    async advance(ms) {
      const end = t + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        t = due[1].at;
        due[1].fn();
        await flush();
      }
      t = end;
    },
    pending: () => timers.size,
  };
  return clock;
}

/** A screen source whose text the test changes; records every read. */
function screens(initial: Record<string, string>) {
  const text = { ...initial };
  const reads: string[] = [];
  const read = async (target: string) => {
    reads.push(target);
    if (!(target in text)) throw new Error(`no terminal ${target}`);
    return text[target]!;
  };
  return { text, reads, read };
}

function setup(initial: Record<string, string> = { t4x: "a\nb\nc\n" }) {
  const clock = fakeClock();
  const src = screens(initial);
  const frames: Record<string, unknown>[] = [];
  const w = new ScreenWatcher(src.read, (f) => frames.push(f as unknown as Record<string, unknown>), clock);
  return { clock, src, frames, w };
}

test("First frame is full", async () => {
  const { clock, frames, w } = setup();
  assert.equal(w.watch("u1", "t4x"), "ok");
  await clock.advance(500);
  assert.deepEqual(frames, [{ type: "screen", origin: "u1", target: "t4x", seq: 1, full: ["a", "b", "c"] }]);
});

test("Only changed lines are sent", async () => {
  const { clock, src, frames, w } = setup();
  w.watch("u1", "t4x");
  await clock.advance(500);
  src.text.t4x = "a\nB\nc\n";
  await clock.advance(500);
  assert.deepEqual(frames[1], { type: "screen", origin: "u1", target: "t4x", seq: 2, changes: [[1, "B"]], length: 3 });
});

test("changes carry growth and shrinking through length", async () => {
  const { clock, src, frames, w } = setup();
  w.watch("u1", "t4x");
  await clock.advance(500);
  src.text.t4x = "a\nb\nc\nd\n";
  await clock.advance(500);
  src.text.t4x = "a\nb\n";
  await clock.advance(500);
  assert.deepEqual(frames.slice(1), [
    { type: "screen", origin: "u1", target: "t4x", seq: 2, changes: [[3, "d"]], length: 4 },
    { type: "screen", origin: "u1", target: "t4x", seq: 3, changes: [], length: 2 },
  ]);
});

test("Unchanged screen sends nothing", async () => {
  const { clock, frames, w } = setup();
  w.watch("u1", "t4x");
  await clock.advance(500);
  await clock.advance(2000);
  assert.equal(frames.length, 1);
});

test("Lease expires after 30 s without renewal; renewal keeps it", async () => {
  const { clock, src, frames, w } = setup();
  w.watch("u1", "t4x");
  await clock.advance(20_000);
  assert.equal(w.watch("u1", "t4x"), "ok"); // renewal at 20 s: lease now ends at 50 s
  await clock.advance(25_000); // 45 s
  src.text.t4x = "x\n";
  await clock.advance(500);
  assert.equal(frames.at(-1)!.seq, 2, "renewed lease still streams, and renewal did not restart seq");
  await clock.advance(5_000); // past 50 s
  const readsAtExpiry = src.reads.length;
  src.text.t4x = "y\n";
  await clock.advance(5_000);
  assert.equal(src.reads.length, readsAtExpiry, "no reads after expiry");
  assert.equal(frames.at(-1)!.seq, 2);
  assert.equal(clock.pending(), 0, "polling stops when no lease is left");
});

test("Watch limit: a fifth lease is refused, renewing an existing one is not", async () => {
  const { w } = setup();
  for (const o of ["u1", "u2", "u3", "u4"]) assert.equal(w.watch(o, "t4x"), "ok");
  assert.equal(w.watch("u5", "t4x"), "watch_limit");
  assert.equal(w.watch("u1", "t4x"), "ok");
  w.unwatch("u2", "t4x");
  assert.equal(w.watch("u5", "t4x"), "ok");
});

test("unwatch stops frames; a new watch starts over with a full frame", async () => {
  const { clock, src, frames, w } = setup();
  w.watch("u1", "t4x");
  await clock.advance(500);
  w.unwatch("u1", "t4x");
  src.text.t4x = "z\n";
  await clock.advance(1000);
  assert.equal(frames.length, 1);
  w.watch("u1", "t4x");
  await clock.advance(500);
  assert.deepEqual(frames[1], { type: "screen", origin: "u1", target: "t4x", seq: 1, full: ["z"] });
});

test("one read per target per poll even with two watchers", async () => {
  const { clock, src, frames, w } = setup();
  w.watch("u1", "t4x");
  w.watch("u2", "t4x");
  await clock.advance(500);
  assert.equal(src.reads.length, 1);
  assert.deepEqual(frames.map((f) => f.origin).sort(), ["u1", "u2"]);
});

test("a failing read ends the lease", async () => {
  const { clock, src, frames, w } = setup();
  w.watch("u1", "t4x");
  await clock.advance(500);
  delete src.text.t4x;
  await clock.advance(500);
  const reads = src.reads.length;
  await clock.advance(2000);
  assert.equal(src.reads.length, reads);
  assert.equal(frames.length, 1);
});

// ---- through the allowlist ----

const lsFixture = JSON.parse(readFileSync(new URL("./fixtures/hc-ls-waiting.json", import.meta.url), "utf8"))
  .terminals as HcTerminalRecord[];
const hc = { ls: async () => lsFixture } as unknown as Hc;
const cmd = (c: Partial<CmdFrame>): CmdFrame => ({ type: "cmd", id: "w1", host: "macbook", origin: "u1", action: "watch", target: "t4x", ...c });

test("watch and unwatch go through the allowlist with the target check", async () => {
  const { w } = setup();
  assert.deepEqual(await handleCmd(cmd({}), hc, w), { type: "result", id: "w1", origin: "u1", ok: true, data: { leaseMs: 30_000 } });
  assert.deepEqual(await handleCmd(cmd({ target: "t2" }), hc, w), { type: "result", id: "w1", origin: "u1", ok: false, error: "target_not_allowed" });
  assert.deepEqual(await handleCmd(cmd({ action: "unwatch" }), hc, w), { type: "result", id: "w1", origin: "u1", ok: true, data: {} });
});

test("watch_limit is reported through the allowlist", async () => {
  const { w } = setup();
  for (const o of ["a", "b", "c", "d"]) w.watch(o, "t4x");
  assert.deepEqual(await handleCmd(cmd({}), hc, w), { type: "result", id: "w1", origin: "u1", ok: false, error: "watch_limit" });
});

test("without a watcher, watch is not an allowed action", async () => {
  assert.deepEqual(await handleCmd(cmd({}), hc), { type: "result", id: "w1", origin: "u1", ok: false, error: "action_not_allowed" });
});
