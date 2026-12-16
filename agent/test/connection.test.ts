import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Backoff } from "../src/backoff.ts";
import { StatusTracker, type Clock } from "../src/status.ts";
import { Agent, NO_SESSION_RECHECK_MS, type EventsProcess, type WsLike } from "../src/agent.ts";
import type { Hc, HcTerminalRecord } from "../src/hc.ts";
import type { Attacher, AttachHandlers } from "../src/attach.ts";
import type { StatusFrame } from "../../shared/protocol.ts";
import { parseLaunchers, type LauncherSet } from "../src/launchers.ts";
import type { ReportFound } from "../src/report.ts";
import type { PostedStore } from "../src/post.ts";
import type { RecapReader } from "../src/recap.ts";

class FakeClock implements Clock {
  t = 0;
  private seq = 0;
  timers = new Map<number, { at: number; fn: () => void; ms: number }>();
  delays: number[] = [];
  now() {
    return this.t;
  }
  setTimeout(fn: () => void, ms: number) {
    const id = ++this.seq;
    this.timers.set(id, { at: this.t + ms, fn, ms });
    this.delays.push(ms);
    return id;
  }
  clearTimeout(h: unknown) {
    this.timers.delete(h as number);
  }
  advance(ms: number) {
    const end = this.t + ms;
    for (;;) {
      const due = [...this.timers].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      this.timers.delete(due[0]);
      this.t = due[1].at;
      due[1].fn();
    }
    this.t = end;
  }
}

test("Outbound connection with reconnect: backoff is 1 s, 2 s, 4 s … capped at 30 s, each within ±20%", () => {
  const exact = new Backoff(() => 0.5); // factor 1.0
  assert.deepEqual(Array.from({ length: 7 }, () => exact.next()), [1000, 2000, 4000, 8000, 16000, 30000, 30000]);
  const low = new Backoff(() => 0);
  const high = new Backoff(() => 1);
  assert.deepEqual([low.next(), low.next(), low.next()], [800, 1600, 3200]);
  assert.deepEqual([high.next(), high.next(), high.next()], [1200, 2400, 4800]);
  for (let i = 0; i < 200; i++) {
    const b = new Backoff();
    const [a, c, d] = [b.next(), b.next(), b.next()];
    assert.ok(a >= 800 && a <= 1200 && c >= 1600 && c <= 2400 && d >= 3200 && d <= 4800);
  }
});

function failingWs(): WsLike {
  const ws: WsLike = { readyState: 3, send() {}, close() {}, onopen: null, onmessage: null, onclose: null, onerror: null };
  queueMicrotask(() => {
    ws.onerror?.({});
    ws.onclose?.({});
  });
  return ws;
}

const quietEvents = (): EventsProcess => ({ onLine() {}, onExit() {}, kill() {} });
const emptyHc = { ls: async () => [] } as unknown as Hc;
const noAttacher: Attacher = { attach: async () => Promise.reject(new Error("no attach in this test")) };

test("Outbound connection with reconnect: three failed attempts wait about 1 s, 2 s, 4 s", async () => {
  const clock = new FakeClock();
  const headersSeen: Record<string, string>[] = [];
  const agent = new Agent({
    config: { hubUrl: "wss://hub.example/agent", token: "t".repeat(32), accessClientId: "id", accessClientSecret: "secret" },
    hc: emptyHc,
    connect: (_url, headers) => {
      headersSeen.push(headers);
      return failingWs();
    },
    attacher: noAttacher,
    startEvents: quietEvents,
    clock,
    backoff: new Backoff(() => 0.5),
    log: () => {},
  });
  agent.start();
  for (let i = 0; i < 3; i++) {
    await new Promise((r) => setImmediate(r));
    clock.advance(clock.delays.at(-1)!);
  }
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(clock.delays.slice(0, 3), [1000, 2000, 4000]);
  assert.equal(headersSeen.length, 4);
  assert.deepEqual(headersSeen[0], {
    Authorization: `Bearer ${"t".repeat(32)}`,
    "CF-Access-Client-Id": "id",
    "CF-Access-Client-Secret": "secret",
  });
  agent.stop();
});

const lsFixture = JSON.parse(readFileSync(new URL("./fixtures/hc-ls-waiting.json", import.meta.url), "utf8"))
  .terminals as HcTerminalRecord[];
const eventLines = readFileSync(new URL("./fixtures/hc-events-waiting.jsonl", import.meta.url), "utf8").trim().split("\n");

test("Throttled status streaming of local terminals: remote terminals are not in the snapshot", () => {
  const tracker = new StatusTracker(() => {}, () => {}, new FakeClock());
  const snap = tracker.setSnapshot(lsFixture);
  const addresses = snap.terminals.map((t) => t.address).sort();
  assert.deepEqual(addresses, ["t2", "t4x"]);
});

test("Throttled status streaming of local terminals: 50 events in one second give at most one status frame", () => {
  const clock = new FakeClock();
  const sent: StatusFrame[] = [];
  const tracker = new StatusTracker((f) => sent.push(f), () => {}, clock);
  tracker.setSnapshot([{ address: "t4x", agent: "claude-code", state: "live", status: "working", turn: 5 }]);
  clock.advance(1000); // the snapshot itself counts as the last send
  const ev = (status: object) =>
    JSON.stringify({ params: { type: "status", terminal: "t4x", data: { status } } });
  for (let i = 0; i < 50; i++) {
    clock.advance(10);
    if (i === 20) tracker.onEventLine(ev({ app: "claude-code", kind: "permission", msg: "approve Bash: ls", state: "blocked" }));
    else if (i < 20) tracker.onEventLine(ev({ app: "claude-code", state: "working" }));
    else tracker.onEventLine(JSON.stringify({ params: { type: "turn", terminal: "t4x", data: { turn: 6 + i, state: "blocked" } } }));
  }
  clock.advance(1000);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.terminal.status, "blocked");
  assert.equal(sent[0]!.terminal.statusMsg, "approve Bash: ls");
});

test("Throttled status streaming of local terminals: the merge example from the captured hc events lines", () => {
  const clock = new FakeClock();
  const sent: StatusFrame[] = [];
  const tracker = new StatusTracker((f) => sent.push(f), () => assert.fail("t4x is known"), clock);
  tracker.setSnapshot([{ address: "t4x", agent: "claude-code", name: "csr-test", state: "live", status: "working", turn: 5 }]);
  // Captured stream: opening snapshot, status working, status blocked (approve Bash), turn, status idle.
  for (const line of eventLines.slice(0, 3)) tracker.onEventLine(line);
  clock.advance(1000);
  assert.equal(sent.length, 1);
  const t = sent[0]!.terminal;
  assert.deepEqual(
    { address: t.address, agent: t.agent, name: t.name, status: t.status, statusKind: t.statusKind, statusMsg: t.statusMsg },
    { address: "t4x", agent: "claude-code", name: "csr-test", status: "blocked", statusKind: "permission", statusMsg: "approve Bash: mkdir -p sub2" },
  );
  // The rest of the stream: back to idle clears the approval detail.
  for (const line of eventLines.slice(3)) tracker.onEventLine(line);
  clock.advance(1000);
  assert.equal(sent.length, 2);
  assert.equal(sent[1]!.terminal.status, "idle");
  assert.equal(sent[1]!.terminal.statusMsg, undefined);
});

test("Throttled status streaming of local terminals: an unknown terminal triggers a snapshot refresh", () => {
  let refreshes = 0;
  const tracker = new StatusTracker(() => {}, () => refreshes++, new FakeClock());
  tracker.setSnapshot([]);
  tracker.onEventLine(JSON.stringify({ params: { type: "status", terminal: "t9", data: { status: { state: "working" } } } }));
  tracker.onEventLine(JSON.stringify({ params: { type: "status", terminal: "macmini/t1", data: { status: { state: "working" } } } }));
  assert.equal(refreshes, 1, "remote terminals are ignored, unknown local ones refresh");
});

test("Throttled status streaming of local terminals: hc events is restarted 2 s after it exits, with a fresh snapshot", async () => {
  const clock = new FakeClock();
  let starts = 0;
  let exit: () => void = () => {};
  let lsCalls = 0;
  const agent = new Agent({
    config: { hubUrl: "ws://127.0.0.1:1/agent", token: "t".repeat(32) },
    hc: { ls: async () => (lsCalls++, []) } as unknown as Hc,
    connect: () => failingWs(),
    attacher: noAttacher,
    startEvents: () => {
      starts++;
      return { onLine() {}, onExit: (cb) => (exit = cb), kill() {} };
    },
    clock,
    backoff: new Backoff(() => 0.5),
    log: () => {},
  });
  agent.start();
  assert.equal(starts, 1);
  exit();
  clock.advance(1999);
  assert.equal(starts, 1);
  const before = lsCalls;
  clock.advance(1);
  assert.equal(starts, 2);
  await new Promise((r) => setImmediate(r));
  assert.ok(lsCalls > before, "a fresh snapshot is taken");
  agent.stop();
});

function openWs() {
  const sent: Record<string, unknown>[] = [];
  const ws: Omit<WsLike, "readyState"> & { readyState: number } = {
    readyState: 0,
    send: (d: string) => void sent.push(JSON.parse(d)),
    close() {},
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
  };
  return { ws, sent };
}

test("Screen watch through the hub socket: term frames go out, and streams close when the socket closes", async () => {
  const clock = new FakeClock();
  const sockets: ReturnType<typeof openWs>[] = [];
  const streams: { handlers: AttachHandlers; closed: boolean; opts: unknown }[] = [];
  const attacher: Attacher = {
    async attach(_t, opts, handlers) {
      const s = { handlers, closed: false, opts };
      streams.push(s);
      return { write() {}, close: () => void (s.closed = true) };
    },
  };
  const hc = {
    ls: async () => lsFixture,
    get: async (t: string) => ({ address: t, cols: 154, rows: 41 }),
  } as unknown as Hc;
  const agent = new Agent({
    config: { hubUrl: "wss://hub.example/agent", token: "t".repeat(32) },
    hc,
    attacher,
    connect: () => {
      const s = openWs();
      sockets.push(s);
      return s.ws;
    },
    startEvents: quietEvents,
    clock,
    backoff: new Backoff(() => 0.5),
    log: () => {},
  });
  agent.start();
  const { ws, sent } = sockets[0]!;
  ws.readyState = 1;
  ws.onopen?.({});
  await new Promise((r) => setImmediate(r));
  ws.onmessage?.({ data: JSON.stringify({ type: "cmd", id: "w1", host: "macbook", origin: "u1", action: "watch", target: "t4x" }) });
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  assert.ok(sent.some((f) => f.type === "result" && f.id === "w1" && f.ok === true));
  assert.deepEqual(streams[0]!.opts, { cols: 154, rows: 41, history: 160 });
  streams[0]!.handlers.onData(Buffer.from("hi"));
  clock.advance(50);
  assert.deepEqual(
    sent.filter((f) => f.type === "term"),
    [{ type: "term", origin: "u1", target: "t4x", seq: 1, reset: true, cols: 154, rows: 41, data: Buffer.from("hi").toString("base64") }],
  );

  ws.readyState = 3;
  ws.onclose?.({});
  assert.equal(streams[0]!.closed, true, "the stream closes with the hub socket");
  agent.stop();
});

test("size events from hc events reach the screen watch", async () => {
  const clock = new FakeClock();
  const sockets: ReturnType<typeof openWs>[] = [];
  let emitLine: (line: string) => void = () => {};
  const events: EventsProcess = { onLine: (cb) => void (emitLine = cb), onExit() {}, kill() {} };
  let onData: (b: Buffer) => void = () => {};
  const attacher: Attacher = {
    attach: async (_t, _o, h) => {
      onData = h.onData;
      return { write() {}, close() {} };
    },
  };
  const hc = { ls: async () => lsFixture, get: async (t: string) => ({ address: t, cols: 154, rows: 41 }) } as unknown as Hc;
  const agent = new Agent({
    config: { hubUrl: "wss://hub.example/agent", token: "t".repeat(32) },
    hc,
    attacher,
    connect: () => {
      const s = openWs();
      sockets.push(s);
      return s.ws;
    },
    startEvents: () => events,
    clock,
    backoff: new Backoff(() => 0.5),
    log: () => {},
  });
  agent.start();
  const { ws, sent } = sockets[0]!;
  ws.readyState = 1;
  ws.onopen?.({});
  ws.onmessage?.({ data: JSON.stringify({ type: "cmd", id: "w1", host: "macbook", origin: "u1", action: "watch", target: "t4x" }) });
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  emitLine(JSON.stringify({ jsonrpc: "2.0", method: "event", params: { type: "size", terminal: "t4x", data: { cols: 120, rows: 40 } } }));
  onData(Buffer.from("x")); // the first frame waits for output and then carries the new size
  clock.advance(50);
  assert.deepEqual(
    sent.filter((f) => f.type === "term").map((f) => [f.cols, f.rows]),
    [[120, 40]],
  );
  agent.stop();
});

test("Session closed: a fresh snapshot follows the result, without the closed terminal", async () => {
  const clock = new FakeClock();
  const sockets: ReturnType<typeof openWs>[] = [];
  let closed = false;
  const hc = {
    ls: async () => (closed ? lsFixture.filter((r) => r.address !== "t4x") : lsFixture),
    get: async (t: string) => ({ address: t }),
    close: async () => {
      closed = true;
      return {};
    },
  } as unknown as Hc;
  const agent = new Agent({
    config: { hubUrl: "wss://hub.example/agent", token: "t".repeat(32) },
    hc,
    connect: () => {
      const s = openWs();
      sockets.push(s);
      return s.ws;
    },
    attacher: noAttacher,
    startEvents: quietEvents,
    clock,
    backoff: new Backoff(() => 0.5),
    log: () => {},
  });
  agent.start();
  const { ws, sent } = sockets[0]!;
  ws.readyState = 1;
  ws.onopen?.({});
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
  const before = sent.length;
  ws.onmessage?.({ data: JSON.stringify({ type: "cmd", id: "c1", host: "macbook", origin: "u1", action: "close", target: "t4x" }) });
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
  const after = sent.slice(before);
  assert.equal(after[0]?.type, "result");
  assert.equal(after[0]?.ok, true);
  const snap = after.find((f) => f.type === "snapshot");
  assert.ok(snap, "a snapshot is sent after a successful close");
  assert.ok(!(snap!.terminals as { address: string }[]).some((t) => t.address === "t4x"));
  agent.stop();
});

test("Session created: a fresh snapshot follows the result, listing the new terminal", async () => {
  const clock = new FakeClock();
  const sockets: ReturnType<typeof openWs>[] = [];
  let created = false;
  const hc = {
    ls: async () => (created ? [...lsFixture, { address: "t5a", agent: "claude-code", state: "live", status: "idle", turn: 0 }] : lsFixture),
    get: async (t: string) => ({ address: t, cwd: "/a" }),
    create: async () => {
      created = true;
      return { address: "t5a" };
    },
  } as unknown as Hc;
  const agent = new Agent({
    config: { hubUrl: "wss://hub.example/agent", token: "t".repeat(32) },
    hc,
    connect: () => {
      const s = openWs();
      sockets.push(s);
      return s.ws;
    },
    attacher: noAttacher,
    startEvents: quietEvents,
    clock,
    backoff: new Backoff(() => 0.5),
    log: () => {},
  });
  agent.start();
  const { ws, sent } = sockets[0]!;
  ws.readyState = 1;
  ws.onopen?.({});
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
  const before = sent.length;
  ws.onmessage?.({ data: JSON.stringify({ type: "cmd", id: "n1", host: "macbook", origin: "u1", action: "create", target: "t4x" }) });
  for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
  const after = sent.slice(before);
  assert.equal(after[0]?.type, "result");
  assert.deepEqual(after[0]?.data, { address: "t5a" });
  const snap = after.find((f) => f.type === "snapshot");
  assert.ok(snap, "a snapshot is sent after a successful create");
  assert.ok((snap!.terminals as { address: string }[]).some((t) => t.address === "t5a"));
  agent.stop();
});

test("Session created in a named directory through the agent: its directory checker is used", async () => {
  const sockets: ReturnType<typeof openWs>[] = [];
  const dirsCreated: string[] = [];
  const hc = {
    ls: async () => lsFixture,
    create: async (dir: string) => {
      dirsCreated.push(dir);
      return { address: "t5c" };
    },
  } as unknown as Hc;
  const agent = new Agent({
    config: { hubUrl: "wss://hub.example/agent", token: "t".repeat(32) },
    hc,
    connect: () => {
      const s = openWs();
      sockets.push(s);
      return s.ws;
    },
    attacher: noAttacher,
    startEvents: quietEvents,
    dirs: { home: "/Users/x", realDir: async (p) => (p === "/Users/x/git/myAgent" ? p : undefined) },
    clock: new FakeClock(),
    backoff: new Backoff(() => 0.5),
    log: () => {},
  });
  agent.start();
  const { ws, sent } = sockets[0]!;
  ws.readyState = 1;
  ws.onopen?.({});
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
  const before = sent.length;
  ws.onmessage?.({ data: JSON.stringify({ type: "cmd", id: "n2", host: "macbook", origin: "u1", action: "create", cwd: "/Users/x/git/myAgent" }) });
  for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
  const result = sent.slice(before).find((f) => f.type === "result");
  assert.deepEqual(result?.data, { address: "t5c" });
  assert.deepEqual(dirsCreated, ["/Users/x/git/myAgent"]);
  agent.stop();
});

test("Periodic snapshots: an unchanged snapshot is not re-sent; a change, a status frame or a reconnect sends it again", async () => {
  const clock = new FakeClock();
  const sockets: ReturnType<typeof openWs>[] = [];
  let records: HcTerminalRecord[] = [{ address: "t1", agent: "claude-code", cwd: "/r", state: "running", status: "idle", turn: 1 }];
  let line: (l: string) => void = () => {};
  const agent = new Agent({
    config: { hubUrl: "wss://hub.example/agent", token: "t".repeat(32) },
    hc: { ls: async () => records.map((r) => ({ ...r })) } as unknown as Hc,
    attacher: noAttacher,
    connect: () => {
      const s = openWs();
      sockets.push(s);
      return s.ws;
    },
    startEvents: () => ({ onLine: (cb) => (line = cb), onExit() {}, kill() {} }),
    clock,
    backoff: new Backoff(() => 0.5),
    log: () => {},
  });
  const flush = async () => {
    for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
  };
  const snaps = (i: number) => sockets[i]!.sent.filter((f) => f.type === "snapshot").length;
  agent.start();
  sockets[0]!.ws.readyState = 1;
  sockets[0]!.ws.onopen?.({});
  await flush();
  assert.equal(snaps(0), 1, "the first snapshot of a connection is sent");

  clock.advance(60_000);
  await flush();
  assert.equal(snaps(0), 1, "an unchanged minute sends nothing");

  records[0]!.turn = 2;
  clock.advance(60_000);
  await flush();
  assert.equal(snaps(0), 2, "a changed snapshot is sent");

  // A status frame changes the hub's copy, so the next snapshot goes out even if it matches the last one.
  line(JSON.stringify({ params: { type: "status", terminal: "t1", data: { status: { state: "working" } } } }));
  clock.advance(1000);
  assert.ok(sockets[0]!.sent.some((f) => f.type === "status"));
  clock.advance(59_000);
  await flush();
  assert.equal(snaps(0), 3, "the snapshot after a status frame is sent");

  sockets[0]!.ws.readyState = 3;
  sockets[0]!.ws.onclose?.({});
  clock.advance(1000);
  sockets[1]!.ws.readyState = 1;
  sockets[1]!.ws.onopen?.({});
  await flush();
  assert.equal(snaps(1), 1, "a new connection gets the snapshot again");
  agent.stop();
});

// ---------- launch options in snapshots ----------

async function firstSnapshot(hc: Hc, launchers?: LauncherSet) {
  const clock = new FakeClock();
  const sockets: ReturnType<typeof openWs>[] = [];
  const agent = new Agent({
    config: { hubUrl: "wss://hub.example/agent", token: "t".repeat(32) },
    hc,
    launchers,
    connect: () => {
      const s = openWs();
      sockets.push(s);
      return s.ws;
    },
    attacher: noAttacher,
    startEvents: quietEvents,
    clock,
    backoff: new Backoff(() => 0.5),
    log: () => {},
  });
  agent.start();
  const { ws, sent } = sockets[0]!;
  ws.readyState = 1;
  ws.onopen?.({});
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
  agent.stop();
  return sent;
}

test("Snapshot advertises launchers and tags terminals", async () => {
  const set = parseLaunchers({
    launchers: [
      { id: "claude", label: "Claude Code", argv: ["claude"] },
      { id: "codex", label: "Codex", argv: ["codex"] },
    ],
    defaultLauncher: "codex",
  });
  const t70 = { address: "t70", agent: null, cwd: "/a", state: "live", status: null, turn: 0 };
  const hc = {
    ls: async () => [...lsFixture, t70],
    lsTagged: async (id: string) => (id === "codex" ? [t70] : []),
    get: async (t: string) => (t === "t70" ? { ...t70, labels: { "csr.launcher": "codex", "csr.name": "refactor" } } : { address: t }),
  } as unknown as Hc;
  const sent = await firstSnapshot(hc, set);
  const snap = sent.find((f) => f.type === "snapshot")!;
  assert.deepEqual(snap.launchers, [
    { id: "claude", label: "Claude Code" },
    { id: "codex", label: "Codex" },
  ]);
  assert.equal(snap.defaultLauncher, "codex");
  const row = (snap.terminals as Record<string, unknown>[]).find((t) => t.address === "t70")!;
  assert.equal(row.launcher, "codex");
  assert.equal(row.name, "refactor");
  assert.equal(row.agent, "");
  assert.equal(row.status, "");
  // Claude rows carry no launcher.
  assert.ok((snap.terminals as Record<string, unknown>[]).filter((t) => t.agent === "claude-code").every((t) => t.launcher === undefined));
  assert.ok(!JSON.stringify(sent).includes('["codex"]'), "argv never leaves the host");
});

test("Built-in config makes no label queries", async () => {
  let tagged = 0;
  const hc = {
    ls: async () => lsFixture,
    lsTagged: async () => {
      tagged++;
      return [];
    },
    get: async (t: string) => ({ address: t }),
  } as unknown as Hc;
  const sent = await firstSnapshot(hc);
  const snap = sent.find((f) => f.type === "snapshot")!;
  assert.equal(tagged, 0);
  assert.deepEqual(snap.launchers, [{ id: "claude", label: "Claude Code" }]);
  assert.equal(snap.defaultLauncher, "claude");
});

test("a status event keeps the launcher of a tagged terminal", () => {
  const frames: StatusFrame[] = [];
  const clock = new FakeClock();
  const tracker = new StatusTracker((f) => frames.push(f), () => {}, clock);
  tracker.setSnapshot([{ address: "t70", agent: "", state: "live", launcher: "codex", name: "refactor" }]);
  clock.advance(1000);
  tracker.onEventLine(JSON.stringify({ params: { type: "status", terminal: "t70", data: { status: { state: "working" } } } }));
  assert.equal(frames.at(-1)?.terminal.launcher, "codex");
  assert.equal(frames.at(-1)?.terminal.name, "refactor");
});

// ---------- Claude Code recap in snapshots ----------

/** A recap reader backed by a map from pid to recap, with the set of pids whose session file exists. */
function fakeRecaps(
  byPid: Map<number, { recap: string; recapAt: number }>,
  sessions: Set<number> = new Set(byPid.keys()),
  reports: Map<number, ReportFound> = new Map(),
) {
  const calls = { read: [] as number[] };
  const reader: RecapReader = {
    read: async (pid) => (calls.read.push(pid), byPid.get(pid)),
    readAll: async (pid) => {
      calls.read.push(pid);
      const recap = byPid.get(pid);
      const report = reports.get(pid);
      return { ...(recap ? { recap } : {}), ...(report ? { report } : {}) };
    },
    hasSession: async (pid) => sessions.has(pid) || reports.has(pid),
  };
  return { reader, calls };
}

async function snapshotsWith(hc: Hc, recap: RecapReader, launchers?: LauncherSet, posted?: PostedStore) {
  const clock = new FakeClock();
  const sockets: ReturnType<typeof openWs>[] = [];
  const agent = new Agent({
    config: { hubUrl: "wss://hub.example/agent", token: "t".repeat(32) },
    hc,
    launchers,
    posted,
    recap,
    connect: () => {
      const s = openWs();
      sockets.push(s);
      return s.ws;
    },
    attacher: noAttacher,
    startEvents: quietEvents,
    clock,
    backoff: new Backoff(() => 0.5),
    log: () => {},
  });
  const flush = async () => {
    for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
  };
  agent.start();
  const { ws, sent } = sockets[0]!;
  ws.readyState = 1;
  ws.onopen?.({});
  await flush();
  const snaps = () => sent.filter((f) => f.type === "snapshot") as { terminals: Record<string, unknown>[] }[];
  const next = async () => {
    clock.advance(60_000);
    await flush();
  };
  return { agent, snaps, next, sent };
}

/** Every frame the agent sent is a snapshot: no result, error or status frame. */
function onlySnapshots(sent: Record<string, unknown>[]): boolean {
  return sent.every((f) => f.type === "snapshot");
}

test("Claude Code recap in snapshots: a Claude Code terminal carries its recap, a tagged launcher terminal never does", async () => {
  const set = parseLaunchers({
    launchers: [
      { id: "claude", label: "Claude Code", argv: ["claude"] },
      { id: "codex", label: "Codex", argv: ["codex"] },
    ],
  });
  const t3m = { address: "t3m", agent: "claude-code", cwd: "/r", state: "live", status: "done", turn: 19 };
  const t70 = { address: "t70", agent: null, cwd: "/a", state: "live", status: null, turn: 0 };
  const pids: Record<string, number> = { t3m: 68637, t70: 70000 };
  const hc = {
    ls: async () => [t3m, t70],
    lsTagged: async (id: string) => (id === "codex" ? [t70] : []),
    get: async (t: string) => ({ address: t, foreground: { pid: pids[t] }, labels: {} }),
  } as unknown as Hc;
  const { reader } = fakeRecaps(
    new Map([
      [68637, { recap: "目標是清理 Spectra change。", recapAt: 1796474690980 }],
      [70000, { recap: "not a Claude session", recapAt: 1 }],
    ]),
  );
  const { agent, snaps } = await snapshotsWith(hc, reader, set);
  agent.stop();
  const terms = snaps()[0]!.terminals;
  const byAddr = (a: string) => terms.find((t) => t.address === a)!;
  assert.equal(byAddr("t3m").recap, "目標是清理 Spectra change。");
  assert.equal(byAddr("t3m").recapAt, 1796474690980);
  assert.equal(byAddr("t70").recap, undefined);
  assert.equal(byAddr("t70").recapAt, undefined);
});

test("No recap is not an error: the snapshot is sent without recap fields", async () => {
  const hc = {
    ls: async () => [{ address: "t3m", agent: "claude-code", cwd: "/r", state: "live", status: "idle", turn: 0 }],
    get: async (t: string) => ({ address: t, foreground: { pid: 68637 } }),
  } as unknown as Hc;
  const { agent, snaps, sent } = await snapshotsWith(hc, fakeRecaps(new Map()).reader);
  agent.stop();
  assert.equal(snaps().length, 1);
  const t = snaps()[0]!.terminals[0]!;
  assert.ok(!("recap" in t) && !("recapAt" in t), JSON.stringify(t));
  assert.ok(onlySnapshots(sent), `no error frame: ${JSON.stringify(sent.map((f) => f.type))}`);
});

test("No recap is not an error: a failing hc get or a missing foreground pid gives no recap", async () => {
  const gets = [async () => Promise.reject(new Error("hc failed")), async (t: string) => ({ address: t, foreground: null })];
  for (const get of gets) {
    const hc = {
      ls: async () => [{ address: "t3m", agent: "claude-code", cwd: "/r", state: "live", status: "idle", turn: 0 }],
      get,
    } as unknown as Hc;
    const { reader, calls } = fakeRecaps(new Map([[68637, { recap: "R", recapAt: 1 }]]));
    const { agent, snaps, sent } = await snapshotsWith(hc, reader);
    agent.stop();
    assert.equal(snaps().length, 1);
    assert.equal(snaps()[0]!.terminals[0]!.recap, undefined);
    assert.deepEqual(calls.read, []);
    assert.ok(onlySnapshots(sent), `no error frame: ${JSON.stringify(sent.map((f) => f.type))}`);
  }
});

test("New recap reaches the hub with the next snapshot, and the pid is looked up again only when its session file is gone", async () => {
  let gets = 0;
  let pid = 68637;
  const hc = {
    ls: async () => [{ address: "t3m", agent: "claude-code", cwd: "/r", state: "live", status: "done", turn: 3 }],
    get: async (t: string) => (gets++, { address: t, foreground: { pid } }),
  } as unknown as Hc;
  const byPid = new Map<number, { recap: string; recapAt: number }>();
  const sessions = new Set([68637]);
  const { reader } = fakeRecaps(byPid, sessions);
  const { agent, snaps, next, sent } = await snapshotsWith(hc, reader);
  assert.equal(snaps().length, 1);
  assert.equal(snaps()[0]!.terminals[0]!.recap, undefined);
  assert.equal(gets, 1);

  await next();
  assert.equal(snaps().length, 1, "nothing changed: no snapshot");
  assert.equal(gets, 1, "the cached pid is reused while its session file exists");

  byPid.set(68637, { recap: "下一步請你決定。", recapAt: 1000 });
  await next();
  assert.equal(snaps().length, 2, "a new recap alone sends the snapshot");
  assert.equal(snaps()[1]!.terminals[0]!.recap, "下一步請你決定。");
  assert.equal(snaps()[1]!.terminals[0]!.recapAt, 1000);
  assert.ok(onlySnapshots(sent), `a recap alone sends no status frame: ${JSON.stringify(sent.map((f) => f.type))}`);

  // Claude Code restarted in the same terminal: the old session file is gone, a new pid runs.
  sessions.delete(68637);
  pid = 70001;
  sessions.add(70001);
  byPid.set(70001, { recap: "新的 session", recapAt: 2000 });
  await next();
  assert.equal(gets, 2, "hc get runs again once the cached pid has no session file");
  assert.equal(snaps().at(-1)!.terminals[0]!.recap, "新的 session");
  agent.stop();
});

test("Status event keeps the recap, and a recap alone sends no status frame", () => {
  const frames: StatusFrame[] = [];
  const clock = new FakeClock();
  const tracker = new StatusTracker((f) => frames.push(f), () => {}, clock);
  tracker.setSnapshot([{ address: "t3m", agent: "claude-code", state: "live", status: "done", recap: "R", recapAt: 1000 }]);
  clock.advance(1000);
  tracker.onEventLine(JSON.stringify({ params: { type: "status", terminal: "t3m", data: { status: { state: "working" } } } }));
  assert.equal(frames.length, 1);
  assert.equal(frames[0]!.terminal.status, "working");
  assert.equal(frames[0]!.terminal.recap, "R");
  assert.equal(frames[0]!.terminal.recapAt, 1000);
});

/** A reader that gives only session names, by pid; every pid listed has a session file. */
function fakeNames(byPid: Map<number, string>): RecapReader {
  return {
    read: async () => undefined,
    readAll: async (pid) => (byPid.has(pid) ? { sessionName: byPid.get(pid)! } : {}),
    hasSession: async () => true,
  };
}

test("Claude Code session name in snapshots: the name reaches the hub, a tagged launcher terminal never carries one", async () => {
  const set = parseLaunchers({
    launchers: [
      { id: "claude", label: "Claude Code", argv: ["claude"] },
      { id: "codex", label: "Codex", argv: ["codex"] },
    ],
  });
  const t3 = { address: "t3", agent: "claude-code", cwd: "/r", state: "live", status: "done", turn: 2 };
  const t2f = { address: "t2f", agent: "claude-code", cwd: "/n", state: "live", status: "idle", turn: 0 };
  const t70 = { address: "t70", agent: null, cwd: "/a", state: "live", status: null, turn: 0 };
  const pids: Record<string, number> = { t3: 64265, t2f: 5000, t70: 70000 };
  const hc = {
    ls: async () => [t3, t2f, t70],
    lsTagged: async (id: string) => (id === "codex" ? [t70] : []),
    get: async (t: string) => ({ address: t, foreground: { pid: pids[t] }, labels: {} }),
  } as unknown as Hc;
  // t2f's file has a derived name, so the reader gives none for it.
  const reader = fakeNames(new Map([[64265, "daily-issue-report-history"], [70000, "not a Claude session"]]));
  const { agent, snaps, sent } = await snapshotsWith(hc, reader, set);
  agent.stop();
  const byAddr = (a: string) => snaps()[0]!.terminals.find((t) => t.address === a)!;
  assert.equal(byAddr("t3").sessionName, "daily-issue-report-history");
  assert.ok(!("sessionName" in byAddr("t2f")), "folder-derived name is left out");
  assert.ok(!("sessionName" in byAddr("t70")), "tagged launcher terminal");
  assert.ok(onlySnapshots(sent));
});

test("Rename reaches the hub with the next snapshot, without a status frame", async () => {
  const hc = {
    ls: async () => [{ address: "t3", agent: "claude-code", cwd: "/r", state: "live", status: "done", turn: 2 }],
    get: async (t: string) => ({ address: t, foreground: { pid: 64265 } }),
  } as unknown as Hc;
  const names = new Map([[64265, "A"]]);
  const { agent, snaps, next, sent } = await snapshotsWith(hc, fakeNames(names));
  assert.equal(snaps()[0]!.terminals[0]!.sessionName, "A");
  await next();
  assert.equal(snaps().length, 1, "nothing changed: no snapshot");
  names.set(64265, "B");
  await next();
  assert.equal(snaps().length, 2, "a new name alone sends the snapshot");
  assert.equal(snaps()[1]!.terminals[0]!.sessionName, "B");
  assert.ok(onlySnapshots(sent), JSON.stringify(sent.map((f) => f.type)));
  agent.stop();
});

test("Status event keeps the session name, and toTerminal keeps only a non-empty string sessionName", () => {
  const frames: StatusFrame[] = [];
  const clock = new FakeClock();
  const tracker = new StatusTracker((f) => frames.push(f), () => {}, clock);
  const snap = tracker.setSnapshot([
    { address: "t3", agent: "claude-code", state: "live", status: "done", sessionName: "A" },
    { address: "b", agent: "claude-code", state: "live", sessionName: "" },
    { address: "c", agent: "claude-code", state: "live", sessionName: 42 },
  ]);
  const t = (a: string) => snap.terminals.find((x) => x.address === a)!;
  assert.equal(t("t3").sessionName, "A");
  for (const a of ["b", "c"]) assert.ok(!("sessionName" in t(a)), a);
  clock.advance(1000);
  tracker.onEventLine(JSON.stringify({ params: { type: "status", terminal: "t3", data: { status: { state: "working" } } } }));
  assert.equal(frames.length, 1);
  assert.equal(frames[0]!.terminal.status, "working");
  assert.equal(frames[0]!.terminal.sessionName, "A");
});

test("toTerminal keeps recap fields only when they are well formed", () => {
  const tracker = new StatusTracker(() => {}, () => {});
  const snap = tracker.setSnapshot([
    { address: "a", agent: "claude-code", state: "live", recap: "R", recapAt: 5 },
    { address: "b", agent: "claude-code", state: "live", recap: "", recapAt: 5 },
    { address: "c", agent: "claude-code", state: "live", recap: "R", recapAt: Number.NaN },
    { address: "d", agent: "claude-code", state: "live", recap: 7, recapAt: 5 },
  ]);
  const t = (a: string) => snap.terminals.find((x) => x.address === a)!;
  assert.deepEqual([t("a").recap, t("a").recapAt], ["R", 5]);
  for (const a of ["b", "c", "d"]) assert.ok(!("recap" in t(a)) && !("recapAt" in t(a)), a);
});

test("a status change during the recap lookup is not overwritten by the snapshot", async () => {
  const clock = new FakeClock();
  const sockets: ReturnType<typeof openWs>[] = [];
  let status = "working";
  let line: (l: string) => void = () => {};
  let release: () => void = () => {};
  const hc = {
    ls: async () => [{ address: "t3m", agent: "claude-code", cwd: "/r", state: "live", status, turn: 1 }],
    get: async (t: string) => ({ address: t, foreground: { pid: 68637 }, status: { state: status } }),
  } as unknown as Hc;
  const reader: RecapReader = {
    hasSession: async () => true,
    // The lookup is slow: it finishes only when the test says so.
    read: () => new Promise((resolve) => (release = () => resolve({ recap: "R", recapAt: 1 }))),
    readAll: () => new Promise((resolve) => (release = () => resolve({ recap: { recap: "R", recapAt: 1 } }))),
  };
  const agent = new Agent({
    config: { hubUrl: "wss://hub.example/agent", token: "t".repeat(32) },
    hc,
    recap: reader,
    connect: () => {
      const s = openWs();
      sockets.push(s);
      return s.ws;
    },
    attacher: noAttacher,
    startEvents: () => ({ onLine: (cb) => (line = cb), onExit() {}, kill() {} }),
    clock,
    backoff: new Backoff(() => 0.5),
    log: () => {},
  });
  const flush = async () => {
    for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
  };
  agent.start();
  const { ws, sent } = sockets[0]!;
  ws.readyState = 1;
  ws.onopen?.({});
  await flush();
  // The first snapshot is waiting on the recap lookup; t3m becomes blocked meanwhile.
  status = "blocked";
  line(JSON.stringify({ params: { type: "status", terminal: "t3m", data: { status: { state: "blocked", kind: "permission", msg: "approve Bash" } } } }));
  release();
  await flush();
  agent.stop();
  const t3m = sent.filter((f) => f.type === "snapshot" || f.type === "status").map((f) => (f.type === "snapshot" ? (f.terminals as Record<string, unknown>[])[0] : (f.terminal as Record<string, unknown>)));
  assert.ok(t3m.length > 0, JSON.stringify(sent));
  assert.equal(t3m.at(-1)!.status, "blocked", `the last frame for t3m must not go back to working: ${JSON.stringify(t3m.map((t) => t.status))}`);
});

test("a terminal whose foreground pid has no Claude Code session file is not looked up with hc get every snapshot", async () => {
  let gets = 0;
  const hc = {
    ls: async () => [{ address: "t9", agent: "claude-code", cwd: "/r", state: "live", status: "idle", turn: 0 }],
    get: async (t: string) => (gets++, { address: t, foreground: { pid: 555 } }),
  } as unknown as Hc;
  const { reader, calls } = fakeRecaps(new Map(), new Set());
  const { agent, next } = await snapshotsWith(hc, reader);
  assert.equal(gets, 1);
  for (let i = 0; i < 5; i++) await next();
  assert.equal(gets, 1, "no hc get while the pid is known to have no session file");
  assert.deepEqual(calls.read, [], "nothing to read without a session file");
  for (let i = 0; i < 5; i++) await next();
  assert.equal(gets, 2, `hc get runs again after ${NO_SESSION_RECHECK_MS} ms`);
  agent.stop();
});

// ---------- Claude Code directory in snapshots ----------

const t6r = { address: "t6r", agent: "claude-code", cwd: "/Users/x/git/pts/newssite", state: "live", status: "idle", turn: 1 };
const t6rGet = (t: string) => ({ address: t, cwd: "/Users/x/git/pts/newssite", foreground: { argv: ["claude"], cwd: "/Users/x/git/sideproject/myAgent", pid: 4242 } });

test("Directory differs from the terminal's cwd: the snapshot carries Claude Code's own directory as dir", async () => {
  const hc = { ls: async () => [t6r], get: async (t: string) => t6rGet(t) } as unknown as Hc;
  for (const recap of [fakeRecaps(new Map()).reader, undefined]) {
    const { agent, snaps } = await snapshotsWith(hc, recap as RecapReader);
    agent.stop();
    const t = snaps()[0]!.terminals[0]!;
    assert.equal(t.cwd, "/Users/x/git/pts/newssite");
    assert.equal(t.dir, "/Users/x/git/sideproject/myAgent", `recap reader ${recap ? "present" : "absent"}`);
  }
});

test("One hc get per terminal: later snapshots reuse the directory, with or without the recap lookup", async () => {
  for (const recap of [fakeRecaps(new Map(), new Set([4242])).reader, undefined]) {
    let gets = 0;
    let turn = 1;
    const hc = { ls: async () => [{ ...t6r, turn }], get: async (t: string) => (gets++, t6rGet(t)) } as unknown as Hc;
    const { agent, snaps, next } = await snapshotsWith(hc, recap as RecapReader);
    assert.equal(gets, 1);
    turn = 2;
    await next();
    agent.stop();
    assert.equal(gets, 1, `no second hc get (recap reader ${recap ? "present" : "absent"})`);
    assert.equal(snaps().at(-1)!.terminals[0]!.dir, "/Users/x/git/sideproject/myAgent");
    assert.equal(snaps().at(-1)!.terminals[0]!.turn, 2);
  }
});

test("Unlisted terminal forgets its directory: a terminal listed again at the same address is read again", async () => {
  let gets = 0;
  let listed = true;
  const hc = { ls: async () => (listed ? [t6r] : []), get: async (t: string) => (gets++, t6rGet(t)) } as unknown as Hc;
  const { agent, next } = await snapshotsWith(hc, undefined as unknown as RecapReader);
  assert.equal(gets, 1);
  listed = false;
  await next();
  listed = true;
  await next();
  agent.stop();
  assert.equal(gets, 2);
});

test("Failed hc get leaves no directory, the snapshot is still sent, and the next snapshot tries again", async () => {
  let gets = 0;
  const hc = { ls: async () => [t6r], get: async () => (gets++, Promise.reject(new Error("hc failed"))) } as unknown as Hc;
  const { agent, snaps, next, sent } = await snapshotsWith(hc, undefined as unknown as RecapReader);
  assert.equal(snaps().length, 1);
  assert.ok(!("dir" in snaps()[0]!.terminals[0]!));
  assert.ok(onlySnapshots(sent));
  await next();
  agent.stop();
  assert.equal(gets, 2);
});

test("A record without a directory is not read again", async () => {
  let gets = 0;
  const hc = {
    ls: async () => [{ address: "t9", agent: "claude-code", state: "live", status: "idle", turn: 0 }],
    get: async (t: string) => (gets++, { address: t, foreground: { argv: ["node"] } }),
  } as unknown as Hc;
  const { agent, snaps, next } = await snapshotsWith(hc, undefined as unknown as RecapReader);
  for (let i = 0; i < 3; i++) await next();
  agent.stop();
  assert.equal(gets, 1);
  assert.ok(!("dir" in snaps()[0]!.terminals[0]!));
});

test("Shell terminal carries no directory and gets no hc get", async () => {
  let gets = 0;
  const hc = {
    ls: async () => [{ address: "t2", agent: "zsh", cwd: "/a", state: "live", status: "idle", turn: 0 }],
    get: async (t: string) => (gets++, { address: t, foreground: { argv: ["claude"], cwd: "/b" } }),
  } as unknown as Hc;
  const { agent, snaps } = await snapshotsWith(hc, undefined as unknown as RecapReader);
  agent.stop();
  assert.equal(gets, 0);
  assert.ok(!("dir" in snaps()[0]!.terminals[0]!));
});

test("Status event keeps the directory", () => {
  const frames: StatusFrame[] = [];
  const clock = new FakeClock();
  const tracker = new StatusTracker((f) => frames.push(f), () => {}, clock);
  tracker.setSnapshot([{ address: "t6r", agent: "claude-code", state: "live", status: "idle", dir: "/Users/x/git/sideproject/myAgent" }]);
  clock.advance(1000);
  tracker.onEventLine(JSON.stringify({ params: { type: "status", terminal: "t6r", data: { status: { state: "working" } } } }));
  assert.equal(frames.length, 1);
  assert.equal(frames[0]!.terminal.status, "working");
  assert.equal(frames[0]!.terminal.dir, "/Users/x/git/sideproject/myAgent");
});

// ---------- Session report in snapshots ----------

const REPORT = {
  id: "41c4077e-0bfa-4794-b191-424c06fb41b1",
  at: 1797246177626,
  issue: 12,
  summary: "完成",
  commits: [],
  verification: [],
  blockers: [],
  decisions: [],
  post: "review" as const,
};

test("Session report in snapshots: a Claude Code terminal carries its report or reportInvalid, a tagged launcher terminal never does", async () => {
  const set = parseLaunchers({
    launchers: [
      { id: "claude", label: "Claude Code", argv: ["claude"] },
      { id: "codex", label: "Codex", argv: ["codex"] },
    ],
  });
  const t4w = { address: "t4w", agent: "claude-code", cwd: "/r", state: "live", status: "done", turn: 1 };
  const t5x = { address: "t5x", agent: "claude-code", cwd: "/r", state: "live", status: "done", turn: 1 };
  const t70 = { address: "t70", agent: null, cwd: "/a", state: "live", status: null, turn: 0 };
  const pids: Record<string, number> = { t4w: 100, t5x: 200, t70: 300 };
  const hc = {
    ls: async () => [t4w, t5x, t70],
    lsTagged: async (id: string) => (id === "codex" ? [t70] : []),
    get: async (t: string) => ({ address: t, foreground: { pid: pids[t] }, labels: {} }),
  } as unknown as Hc;
  const reports = new Map<number, ReportFound>([
    [100, { report: REPORT }],
    [200, { invalid: 1797246177626 }],
    [300, { report: REPORT }],
  ]);
  const { reader } = fakeRecaps(new Map(), new Set(), reports);
  const { agent, snaps, sent } = await snapshotsWith(hc, reader, set);
  agent.stop();
  const byAddr = (a: string) => snaps()[0]!.terminals.find((t) => t.address === a)!;
  assert.deepEqual(byAddr("t4w").report, REPORT);
  assert.equal(byAddr("t4w").reportInvalid, undefined);
  assert.equal(byAddr("t5x").reportInvalid, 1797246177626);
  assert.equal(byAddr("t5x").report, undefined);
  assert.equal(byAddr("t70").report, undefined);
  assert.equal(byAddr("t70").reportInvalid, undefined);
  assert.ok(onlySnapshots(sent), `no error frame: ${JSON.stringify(sent.map((f) => f.type))}`);
});

test("a new report alone makes the next periodic snapshot differ", async () => {
  const hc = {
    ls: async () => [{ address: "t4w", agent: "claude-code", cwd: "/r", state: "live", status: "done", turn: 3 }],
    get: async (t: string) => ({ address: t, foreground: { pid: 100 } }),
  } as unknown as Hc;
  const reports = new Map<number, ReportFound>();
  const { reader } = fakeRecaps(new Map(), new Set([100]), reports);
  const { agent, snaps, next } = await snapshotsWith(hc, reader);
  assert.equal(snaps().length, 1);
  assert.equal(snaps()[0]!.terminals[0]!.report, undefined);
  reports.set(100, { report: REPORT });
  await next();
  agent.stop();
  assert.equal(snaps().length, 2);
  assert.deepEqual(snaps()[1]!.terminals[0]!.report, REPORT);
});

test("Status event keeps the report and reportInvalid", () => {
  const frames: StatusFrame[] = [];
  const clock = new FakeClock();
  const tracker = new StatusTracker((f) => frames.push(f), () => {}, clock);
  tracker.setSnapshot([
    { address: "t4w", agent: "claude-code", state: "live", status: "done", report: REPORT },
    { address: "t5x", agent: "claude-code", state: "live", status: "done", reportInvalid: 7 },
  ]);
  clock.advance(1000);
  tracker.onEventLine(JSON.stringify({ params: { type: "status", terminal: "t4w", data: { status: { state: "working" } } } }));
  tracker.onEventLine(JSON.stringify({ params: { type: "status", terminal: "t5x", data: { status: { state: "working" } } } }));
  assert.deepEqual(frames[0]!.terminal.report, REPORT);
  assert.equal(frames[1]!.terminal.reportInvalid, 7);
});

test("toTerminal keeps report fields only when they are well formed", () => {
  const tracker = new StatusTracker(() => {}, () => {});
  const snap = tracker.setSnapshot([
    { address: "a", agent: "claude-code", state: "live", report: REPORT, reportInvalid: 5 },
    { address: "b", agent: "claude-code", state: "live", report: "x", reportInvalid: Number.NaN },
    { address: "c", agent: "claude-code", state: "live", report: null, reportInvalid: "5" },
  ]);
  const t = (a: string) => snap.terminals.find((x) => x.address === a)!;
  assert.deepEqual(t("a").report, REPORT);
  assert.equal(t("a").reportInvalid, undefined, "a report wins over reportInvalid");
  for (const a of ["b", "c"]) assert.ok(!("report" in t(a)) && !("reportInvalid" in t(a)), a);
});

test("a report recorded as posted carries the recorded postedUrl in snapshots", async () => {
  const hc = {
    ls: async () => [{ address: "t4w", agent: "claude-code", cwd: "/r", state: "live", status: "done", turn: 3 }],
    get: async (t: string) => ({ address: t, foreground: { pid: 100 } }),
  } as unknown as Hc;
  const recorded = new Map<string, string>();
  const posted: PostedStore = { get: (id) => recorded.get(id), record: async (id, url) => void recorded.set(id, url) };
  const { reader } = fakeRecaps(new Map(), new Set([100]), new Map([[100, { report: REPORT }]]));
  const { agent, snaps, next } = await snapshotsWith(hc, reader, undefined, posted);
  assert.equal(snaps()[0]!.terminals[0]!.report && (snaps()[0]!.terminals[0]!.report as { postedUrl?: string }).postedUrl, undefined);
  await posted.record(REPORT.id, "https://github.com/fripig/myAgent/issues/12#issuecomment-1");
  await next();
  agent.stop();
  assert.equal(snaps().length, 2);
  assert.equal((snaps()[1]!.terminals[0]!.report as { postedUrl?: string }).postedUrl, "https://github.com/fripig/myAgent/issues/12#issuecomment-1");
});

test("Skill installed while running: reportSkill false clears in the next periodic snapshot", async () => {
  const clock = new FakeClock();
  const sockets: ReturnType<typeof openWs>[] = [];
  let installed = false;
  const set = parseLaunchers({ launchers: [{ id: "claude", label: "Claude Code", argv: ["claude"] }] });
  const agent = new Agent({
    config: { hubUrl: "wss://hub.example/agent", token: "t".repeat(32) },
    hc: emptyHc,
    launchers: set,
    reportSkill: () => installed,
    attacher: noAttacher,
    connect: () => {
      const s = openWs();
      sockets.push(s);
      return s.ws;
    },
    startEvents: quietEvents,
    clock,
    backoff: new Backoff(() => 0.5),
    log: () => {},
  });
  const flush = async () => {
    for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
  };
  agent.start();
  sockets[0]!.ws.readyState = 1;
  sockets[0]!.ws.onopen?.({});
  await flush();
  const snaps = () => sockets[0]!.sent.filter((f) => f.type === "snapshot");
  assert.deepEqual(snaps()[0]!.launchers, [{ id: "claude", label: "Claude Code", reportSkill: false }]);
  installed = true;
  clock.advance(60_000);
  await flush();
  assert.equal(snaps().length, 2, "the launcher change alone sends a snapshot");
  assert.deepEqual(snaps()[1]!.launchers, [{ id: "claude", label: "Claude Code" }]);
  agent.stop();
});
