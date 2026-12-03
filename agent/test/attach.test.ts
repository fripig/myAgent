import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { createAttacher, type ConnectChild } from "../src/attach.ts";
import { HcFailure, HC_SUBCOMMANDS } from "../src/hc.ts";

// Core → client frames of one recorded attach (task 1.1): attach reply, first paint, output, CLOSE.
const FIXTURE = readFileSync(new URL("./fixtures/hc-attach-framed.bin", import.meta.url));
const HELLO_OK = JSON.stringify({ id: 0, jsonrpc: "2.0", result: { generation: 1, framed: true, features: ["framed", "attach", "events"] } }) + "\n";

interface Frame {
  channel: number;
  kind: number;
  payload: Buffer;
}

/** Split client bytes into the hello line and the frames after it. */
function parseClient(bytes: Buffer): { hello: unknown; frames: Frame[] } {
  const nl = bytes.indexOf(0x0a);
  const hello = JSON.parse(bytes.subarray(0, nl).toString("utf8"));
  const frames: Frame[] = [];
  let at = nl + 1;
  while (at + 9 <= bytes.length) {
    const channel = bytes.readUInt32LE(at);
    const kind = bytes[at + 4]!;
    const len = bytes.readUInt32LE(at + 5);
    frames.push({ channel, kind, payload: bytes.subarray(at + 9, at + 9 + len) });
    at += 9 + len;
  }
  return { hello, frames };
}

function fakeConnect() {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const written: Buffer[] = [];
  stdin.on("data", (b: Buffer) => written.push(b));
  const events = new EventEmitter();
  let killed = 0;
  const child: ConnectChild = Object.assign(events, {
    stdin,
    stdout,
    kill() {
      killed++;
      stdout.end();
      events.emit("exit", null);
      return true;
    },
  });
  return {
    spawn: () => child,
    stdout,
    client: () => parseClient(Buffer.concat(written)),
    killed: () => killed,
  };
}

const tick = () => new Promise((r) => setImmediate(r));

test("replays a recorded attach: output, credit, close", async () => {
  const fake = fakeConnect();
  const data: Buffer[] = [];
  let closed: unknown = undefined;
  const p = createAttacher(fake.spawn).attach("t5b", { cols: 200, rows: 120, history: 160 }, {
    onData: (b) => data.push(b),
    onClose: (info) => (closed = info),
  });
  fake.stdout.write(HELLO_OK);
  await tick();
  fake.stdout.write(FIXTURE);
  await p;
  await tick();

  const out = Buffer.concat(data).toString("latin1");
  assert.ok(out.startsWith("\x18\x1b[!p"), "first paint comes first");
  assert.ok(out.includes("\x1b[?1000h\x1b[?1006h"), "output after the paint is delivered");
  assert.deepEqual((closed as { reason?: string })?.reason, "killed");

  const { hello, frames } = fake.client();
  assert.deepEqual(hello, { jsonrpc: "2.0", id: 0, method: "hello", params: { framed: true } });
  const req = JSON.parse(frames[0]!.payload.toString("utf8"));
  assert.deepEqual([frames[0]!.channel, frames[0]!.kind], [0, 0]);
  assert.deepEqual(req, {
    jsonrpc: "2.0",
    id: 1,
    method: "terminal.attach",
    params: { terminal: "t5b", cols: 200, rows: 120, observe: false, history: 160 },
  });
  // One CREDIT (kind 1, u32 LE byte count) per DATA frame received; the fixture has 10 DATA frames.
  const credits = frames.filter((f) => f.kind === 1);
  assert.equal(credits.length, 10);
  assert.ok(credits.every((f) => f.channel === 1 && f.payload.length === 4));
  assert.equal(
    credits.reduce((n, f) => n + f.payload.readUInt32LE(0), 0),
    Buffer.concat(data).length,
  );
  assert.equal(fake.killed(), 1, "the connection ends after CLOSE");
});

test("Connect is used only to attach", async () => {
  const fake = fakeConnect();
  const p = createAttacher(fake.spawn).attach("t5b", { cols: 200, rows: 120, history: 160 }, { onData() {}, onClose() {} });
  fake.stdout.write(HELLO_OK);
  await tick();
  fake.stdout.write(FIXTURE);
  const s = await p;
  s.write(Buffer.from("x"));
  await tick();
  const { hello, frames } = fake.client();
  const methods = [(hello as { method: string }).method, ...frames.filter((f) => f.channel === 0).map((f) => JSON.parse(f.payload.toString()).method)];
  assert.deepEqual(methods, ["hello", "terminal.attach"]);
  assert.ok((HC_SUBCOMMANDS as readonly string[]).includes("connect"));
});

test("frames split into single bytes decode the same", async () => {
  const fake = fakeConnect();
  const data: Buffer[] = [];
  const p = createAttacher(fake.spawn).attach("t5b", { cols: 200, rows: 120, history: 160 }, { onData: (b) => data.push(b), onClose() {} });
  for (const b of Buffer.concat([Buffer.from(HELLO_OK), FIXTURE])) fake.stdout.write(Buffer.from([b]));
  await p;
  await tick();
  assert.ok(Buffer.concat(data).toString("latin1").includes("mouse-on\r\n"));
});

test("write sends input as one DATA frame on the stream channel", async () => {
  const fake = fakeConnect();
  const p = createAttacher(fake.spawn).attach("t5b", { cols: 200, rows: 120, history: 0 }, { onData() {}, onClose() {} });
  fake.stdout.write(HELLO_OK);
  await tick();
  // Only the attach reply, so the stream stays open.
  const replyLen = FIXTURE.readUInt32LE(5);
  fake.stdout.write(FIXTURE.subarray(0, 9 + replyLen));
  const s = await p;
  s.write(Buffer.from("\x1b[<0;10;5M", "latin1"));
  await tick();
  const last = fake.client().frames.at(-1)!;
  assert.deepEqual([last.channel, last.kind, last.payload.toString("latin1")], [1, 0, "\x1b[<0;10;5M"]);
});

test("close ends the connection and writes nothing to the program", async () => {
  const fake = fakeConnect();
  let closed = 0;
  const p = createAttacher(fake.spawn).attach("t5b", { cols: 200, rows: 120, history: 0 }, { onData() {}, onClose: () => closed++ });
  fake.stdout.write(HELLO_OK);
  await tick();
  fake.stdout.write(FIXTURE.subarray(0, 9 + FIXTURE.readUInt32LE(5)));
  const s = await p;
  const before = fake.client().frames.length;
  s.close();
  await tick();
  assert.equal(fake.killed(), 1);
  assert.equal(fake.client().frames.length, before);
  assert.equal(closed, 0, "a close the agent asked for is not reported back");
});

test("a core without framed or attach fails with hc_failed", async () => {
  const fake = fakeConnect();
  const p = createAttacher(fake.spawn).attach("t5b", { cols: 80, rows: 24, history: 0 }, { onData() {}, onClose() {} });
  fake.stdout.write(JSON.stringify({ id: 0, jsonrpc: "2.0", result: { generation: 1, framed: false, features: ["events"] } }) + "\n");
  await assert.rejects(p, (e: unknown) => e instanceof HcFailure && e.code === "hc_failed" && /framed|attach/.test(e.detail));
  assert.equal(fake.killed(), 1);
});

test("an attach error reply fails with its kind", async () => {
  const fake = fakeConnect();
  const p = createAttacher(fake.spawn).attach("t9", { cols: 80, rows: 24, history: 0 }, { onData() {}, onClose() {} });
  fake.stdout.write(HELLO_OK);
  await tick();
  const body = Buffer.from(JSON.stringify({ id: 1, jsonrpc: "2.0", error: { code: -32000, message: "not_found", data: { kind: "not_found" } } }));
  const head = Buffer.alloc(9);
  head.writeUInt32LE(0, 0);
  head[4] = 0;
  head.writeUInt32LE(body.length, 5);
  fake.stdout.write(Buffer.concat([head, body]));
  await assert.rejects(p, (e: unknown) => e instanceof HcFailure && e.detail.includes("not_found"));
  assert.equal(fake.killed(), 1);
});

test("no answer within the timeout fails and kills the connection", async () => {
  const fake = fakeConnect();
  const p = createAttacher(fake.spawn, 20).attach("t5b", { cols: 80, rows: 24, history: 0 }, { onData() {}, onClose() {} });
  await assert.rejects(p, (e: unknown) => e instanceof HcFailure && /timed out/.test(e.detail));
  assert.equal(fake.killed(), 1);
});

test("the connection ending reports close", async () => {
  const fake = fakeConnect();
  let closed = 0;
  const p = createAttacher(fake.spawn).attach("t5b", { cols: 80, rows: 24, history: 0 }, { onData() {}, onClose: () => closed++ });
  fake.stdout.write(HELLO_OK);
  await tick();
  fake.stdout.write(FIXTURE.subarray(0, 9 + FIXTURE.readUInt32LE(5)));
  await p;
  fake.stdout.end();
  await tick();
  assert.equal(closed, 1);
});
