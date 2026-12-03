import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TermWatcher } from "../src/watch.ts";
import { handleCmd } from "../src/allowlist.ts";
import { HcFailure, type Hc, type HcTerminalRecord } from "../src/hc.ts";
import type { Attacher, AttachHandlers, AttachOptions } from "../src/attach.ts";
import type { Clock } from "../src/status.ts";
import type { CmdFrame, TermFrame } from "../../shared/protocol.ts";

const flush = async () => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
};

function fakeClock() {
  let t = 0;
  let next = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const clock: Clock & { advance(ms: number): Promise<void> } = {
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
  };
  return clock;
}

interface FakeStream {
  target: string;
  opts: AttachOptions;
  handlers: AttachHandlers;
  written: Buffer[];
  closed: boolean;
  /** Core output arriving on this stream. */
  out(text: string | Buffer): void;
}

function fakeAttacher() {
  const streams: FakeStream[] = [];
  let failWith: Error | null = null;
  let hold: Promise<void> | null = null;
  const attacher: Attacher = {
    async attach(target, opts, handlers) {
      if (hold) await hold;
      if (failWith) throw failWith;
      const s: FakeStream = {
        target,
        opts,
        handlers,
        written: [],
        closed: false,
        out: (x) => handlers.onData(typeof x === "string" ? Buffer.from(x, "latin1") : x),
      };
      streams.push(s);
      return { write: (b) => void s.written.push(b), close: () => void (s.closed = true) };
    },
  };
  return {
    attacher,
    streams,
    failNext: (e: Error | null) => (failWith = e),
    holdUntil: (p: Promise<void> | null) => (hold = p),
  };
}

function setup(sizes: Record<string, { cols: number; rows: number }> = { t4x: { cols: 154, rows: 41 } }) {
  const clock = fakeClock();
  const att = fakeAttacher();
  const frames: TermFrame[] = [];
  const w = new TermWatcher({
    getSize: async (t) => {
      const s = sizes[t];
      if (!s) throw new HcFailure(`not_found: ${t}`);
      return s;
    },
    attacher: att.attacher,
    emit: (f) => frames.push(f),
    clock,
  });
  return { clock, att, frames, w };
}

const b64 = (s: string) => Buffer.from(s, "latin1").toString("base64");
const decode = (f: TermFrame) => Buffer.from(f.data, "base64");

test("First frame resets the screen", async () => {
  const { clock, att, frames, w } = setup();
  assert.equal(await w.watch("u1", "t4x"), "ok");
  assert.equal(att.streams.length, 1);
  assert.deepEqual(att.streams[0]!.opts, { cols: 154, rows: 41, history: 160 });
  att.streams[0]!.out("PAINT");
  await clock.advance(50);
  assert.deepEqual(frames, [{ type: "term", origin: "u1", target: "t4x", seq: 1, reset: true, cols: 154, rows: 41, data: b64("PAINT") }]);
});

test("Output is batched", async () => {
  const { clock, att, frames, w } = setup();
  await w.watch("u1", "t4x");
  att.streams[0]!.out("P");
  await clock.advance(50);
  for (let i = 0; i < 30; i++) att.streams[0]!.out(String(i % 10));
  await clock.advance(49);
  assert.equal(frames.length, 1, "nothing before 50 ms");
  await clock.advance(1);
  assert.equal(frames.length, 2);
  assert.deepEqual(frames[1], { type: "term", origin: "u1", target: "t4x", seq: 2, cols: 154, rows: 41, data: b64("012345678901234567890123456789") });
});

test("Large output is split", async () => {
  const { clock, att, frames, w } = setup();
  await w.watch("u1", "t4x");
  const big = Buffer.alloc(80 * 1024, 0x61);
  att.streams[0]!.out(big);
  await clock.advance(50);
  assert.deepEqual(
    frames.map((f) => f.seq),
    [1, 2, 3],
  );
  assert.ok(frames.every((f) => decode(f).length <= 32 * 1024));
  assert.equal(Buffer.concat(frames.map(decode)).length, 80 * 1024);
  assert.equal(frames[0]!.reset, true);
  assert.equal(frames[1]!.reset, undefined);
});

test("Size change", async () => {
  const { clock, att, frames, w } = setup();
  await w.watch("u1", "t4x");
  att.streams[0]!.out("P");
  await clock.advance(50);
  w.onEventLine(JSON.stringify({ jsonrpc: "2.0", method: "event", params: { type: "size", terminal: "t9", data: { cols: 10, rows: 10 } } }));
  w.onEventLine(JSON.stringify({ jsonrpc: "2.0", method: "event", params: { type: "status", terminal: "t4x", data: { status: "working" } } }));
  w.onEventLine("not json");
  await clock.advance(100);
  assert.equal(frames.length, 1, "other terminals and other events change nothing");

  w.onEventLine(JSON.stringify({ jsonrpc: "2.0", method: "event", params: { type: "size", terminal: "t4x", data: { cols: 120, rows: 40 } } }));
  await clock.advance(50);
  assert.deepEqual(frames[1], { type: "term", origin: "u1", target: "t4x", seq: 2, cols: 120, rows: 40, data: "" });
  att.streams[0]!.out("Q");
  await clock.advance(50);
  assert.deepEqual(frames[2], { type: "term", origin: "u1", target: "t4x", seq: 3, cols: 120, rows: 40, data: b64("Q") });
});

test("a size change before the first output waits for the first paint", async () => {
  const { clock, att, frames, w } = setup();
  await w.watch("u1", "t4x");
  w.onEventLine(JSON.stringify({ jsonrpc: "2.0", method: "event", params: { type: "size", terminal: "t4x", data: { cols: 120, rows: 40 } } }));
  await clock.advance(100);
  assert.deepEqual(frames, [], "no empty first frame");
  att.streams[0]!.out("hi");
  await clock.advance(50);
  assert.deepEqual(frames, [{ type: "term", origin: "u1", target: "t4x", seq: 1, reset: true, cols: 120, rows: 40, data: b64("hi") }]);
});

test("Lease expires; renewal keeps the stream and its seq", async () => {
  const { clock, att, frames, w } = setup();
  await w.watch("u1", "t4x");
  att.streams[0]!.out("P");
  await clock.advance(20_000);
  assert.equal(await w.watch("u1", "t4x"), "ok");
  await clock.advance(20_000);
  assert.equal(att.streams.length, 1, "renewal does not attach again");
  assert.equal(att.streams[0]!.closed, false, "renewed lease is alive at 40 s");
  att.streams[0]!.out("Q");
  await clock.advance(50);
  assert.equal(frames.at(-1)!.seq, 2);
  await clock.advance(10_000);
  assert.equal(att.streams[0]!.closed, true, "expired 30 s after the last watch");
  att.streams[0]!.out("late");
  await clock.advance(100);
  assert.equal(frames.length, 2, "no frames after expiry");
});

test("Watch limit", async () => {
  const sizes = { t1: { cols: 80, rows: 24 } };
  const { w } = setup(sizes);
  for (const o of ["a", "b", "c", "d"]) assert.equal(await w.watch(o, "t1"), "ok");
  assert.equal(await w.watch("e", "t1"), "watch_limit");
  assert.equal(await w.watch("a", "t1"), "ok", "renewing an existing lease is not refused");
});

test("unwatch closes the stream; a new watch starts over with a reset frame", async () => {
  const { clock, att, frames, w } = setup();
  await w.watch("u1", "t4x");
  att.streams[0]!.out("P");
  await clock.advance(50);
  w.unwatch("u1", "t4x");
  assert.equal(att.streams[0]!.closed, true);
  await w.watch("u1", "t4x");
  att.streams[1]!.out("P2");
  await clock.advance(50);
  assert.deepEqual(
    frames.map((f) => [f.seq, f.reset]),
    [
      [1, true],
      [1, true],
    ],
  );
});

test("a stream that closes ends its lease", async () => {
  const { clock, att, frames, w } = setup();
  await w.watch("u1", "t4x");
  att.streams[0]!.out("P");
  att.streams[0]!.handlers.onClose({ reason: "killed" });
  await clock.advance(100);
  assert.equal(frames.length, 0, "pending output of an ended lease is dropped");
  assert.equal(await w.watch("u1", "t4x"), "ok");
  assert.equal(att.streams.length, 2, "the next watch attaches again");
});

test("a failing size read or attach fails the watch and keeps no lease", async () => {
  const { att, w } = setup({});
  await assert.rejects(w.watch("u1", "t4x"), HcFailure);
  const s = setup();
  s.att.failNext(new HcFailure("terminal.attach: not_found"));
  await assert.rejects(s.w.watch("u1", "t4x"), HcFailure);
  s.att.failNext(null);
  for (const o of ["a", "b", "c", "d"]) assert.equal(await s.w.watch(o, "t4x"), "ok", "failed watches hold no slot");
  assert.equal(att.streams.length, 0);
});

test("unwatch during attach closes the stream once it opens", async () => {
  const { att, w } = setup();
  let release!: () => void;
  att.holdUntil(new Promise<void>((r) => (release = r)));
  const p = w.watch("u1", "t4x");
  await flush();
  w.unwatch("u1", "t4x");
  att.holdUntil(null);
  release();
  await p;
  assert.equal(att.streams[0]!.closed, true);
});

test("stop closes every stream", async () => {
  const { att, w } = setup({ t1: { cols: 80, rows: 24 }, t2: { cols: 80, rows: 24 } });
  await w.watch("u1", "t1");
  await w.watch("u1", "t2");
  w.stop();
  assert.deepEqual(
    att.streams.map((s) => s.closed),
    [true, true],
  );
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
  for (const o of ["a", "b", "c", "d"]) await w.watch(o, "t4x");
  assert.deepEqual(await handleCmd(cmd({}), hc, w), { type: "result", id: "w1", origin: "u1", ok: false, error: "watch_limit" });
});

test("an attach failure is reported as hc_failed", async () => {
  const { att, w } = setup();
  att.failNext(new HcFailure("terminal.attach: not_found"));
  assert.deepEqual(await handleCmd(cmd({}), hc, w), {
    type: "result",
    id: "w1",
    origin: "u1",
    ok: false,
    error: "hc_failed",
    detail: "terminal.attach: not_found",
  });
});

test("without a watcher, watch is not an allowed action", async () => {
  assert.deepEqual(await handleCmd(cmd({}), hc), { type: "result", id: "w1", origin: "u1", ok: false, error: "action_not_allowed" });
});
