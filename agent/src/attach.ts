// Framed `hc connect` client for `terminal.attach` (design: "Framed hc connect client for
// terminal.attach"). After the `hello` line every message is a frame: `channel: u32 LE`,
// `kind: u8`, `length: u32 LE`, payload. Channel 0 carries JSON-RPC; the attach reply names the
// stream channel. Only `hello` and `terminal.attach` are ever called on this connection.

import { spawn } from "node:child_process";
import type { EventEmitter } from "node:events";
import type { Readable, Writable } from "node:stream";
import { LIMITS } from "../../shared/protocol.ts";
import { HcFailure, hcEnv } from "./hc.ts";

const HEADER = 9;
const KIND_DATA = 0;
const KIND_CREDIT = 1;
const KIND_CLOSE = 2;
const CONTROL = 0;

/** The `hc connect` process as the attacher needs it (a ChildProcess, or a fake in tests). */
export interface ConnectChild extends EventEmitter {
  stdin: Writable;
  stdout: Readable;
  kill(): boolean;
}

export interface AttachOptions {
  cols: number;
  rows: number;
  /** Scrollback lines the first paint starts with (main screen only). */
  history: number;
}

export interface AttachHandlers {
  /** Terminal output, first paint first. */
  onData(bytes: Buffer): void;
  /** The stream ended on its own (CLOSE frame, or the connection went); not called after `close()`. */
  onClose(info: unknown): void;
}

export interface AttachStream {
  /** Write input bytes to the program. */
  write(bytes: Buffer): void;
  /** End the stream; nothing is written to the program. */
  close(): void;
}

export interface Attacher {
  attach(target: string, opts: AttachOptions, handlers: AttachHandlers): Promise<AttachStream>;
}

export function spawnConnect(hcPath: string): ConnectChild {
  return spawn(hcPath, ["connect"], { env: hcEnv(), stdio: ["pipe", "pipe", "ignore"] }) as ConnectChild;
}

function frame(channel: number, kind: number, payload: Buffer): Buffer {
  const head = Buffer.alloc(HEADER);
  head.writeUInt32LE(channel, 0);
  head[4] = kind;
  head.writeUInt32LE(payload.length, 5);
  return Buffer.concat([head, payload]);
}

function parseJson(bytes: Buffer): Record<string, unknown> | null {
  try {
    const v = JSON.parse(bytes.toString("utf8"));
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function errorDetail(reply: Record<string, unknown>): string {
  const err = reply.error as { message?: unknown; data?: { kind?: unknown } } | undefined;
  const kind = typeof err?.data?.kind === "string" ? err.data.kind : undefined;
  const message = typeof err?.message === "string" ? err.message : undefined;
  return `terminal.attach: ${kind ?? message ?? "error"}`;
}

export function createAttacher(spawnChild: () => ConnectChild, timeoutMs: number = LIMITS.hcTimeoutMs): Attacher {
  return {
    attach(target, opts, handlers) {
      return new Promise<AttachStream>((resolve, reject) => {
        const child = spawnChild();
        let phase: "hello" | "attach" | "open" | "done" = "hello";
        let buf: Buffer = Buffer.alloc(0);
        let channel = -1;

        const timer = setTimeout(() => fail(`timed out after ${timeoutMs} ms`), timeoutMs);

        function end(): void {
          clearTimeout(timer);
          if (phase === "done") return;
          phase = "done";
          child.kill();
        }
        function fail(detail: string): void {
          if (phase === "open" || phase === "done") return;
          end();
          reject(new HcFailure(detail));
        }
        function send(bytes: Buffer): void {
          if (phase === "done") return;
          child.stdin.write(bytes);
        }

        const stream: AttachStream = {
          write: (bytes) => send(frame(channel, KIND_DATA, bytes)),
          close: end,
        };

        function onFrame(ch: number, kind: number, payload: Buffer): void {
          if (phase === "attach") {
            if (ch !== CONTROL) return;
            const reply = parseJson(payload);
            if (!reply || reply.id !== 1) return;
            const result = reply.result as { channel?: unknown } | undefined;
            if (reply.error || typeof result?.channel !== "number") return fail(errorDetail(reply));
            channel = result.channel;
            phase = "open";
            clearTimeout(timer);
            resolve(stream);
            return;
          }
          if (phase !== "open" || ch !== channel) return;
          if (kind === KIND_DATA) {
            handlers.onData(payload);
            const credit = Buffer.alloc(4);
            credit.writeUInt32LE(payload.length, 0);
            send(frame(channel, KIND_CREDIT, credit));
          } else if (kind === KIND_CLOSE) {
            end();
            handlers.onClose(parseJson(payload));
          }
          // Other kinds (RESIZE, FOCUS, FACTS) are not used here.
        }

        function drain(): void {
          if (phase === "hello") {
            const nl = buf.indexOf(0x0a);
            if (nl < 0) return;
            const hello = parseJson(buf.subarray(0, nl));
            buf = buf.subarray(nl + 1);
            const result = (hello?.result ?? {}) as { framed?: unknown; generation?: unknown; features?: unknown };
            const features = Array.isArray(result.features) ? result.features : [];
            if (result.generation !== 1 || result.framed !== true || !features.includes("framed") || !features.includes("attach")) {
              return fail("hc connect: core lacks framed attach (generation 1 with framed and attach)");
            }
            phase = "attach";
            const params = { terminal: target, cols: opts.cols, rows: opts.rows, observe: false, history: opts.history };
            send(frame(CONTROL, KIND_DATA, Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "terminal.attach", params }))));
          }
          while (phase === "attach" || phase === "open") {
            if (buf.length < HEADER) return;
            const len = buf.readUInt32LE(5);
            if (buf.length < HEADER + len) return;
            const ch = buf.readUInt32LE(0);
            const kind = buf[4]!;
            const payload = buf.subarray(HEADER, HEADER + len);
            buf = buf.subarray(HEADER + len);
            onFrame(ch, kind, payload);
          }
        }

        child.stdout.on("data", (chunk: Buffer) => {
          if (phase === "done") return;
          buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk]);
          drain();
        });
        const gone = () => {
          if (phase === "open") {
            end();
            handlers.onClose(null);
          } else fail("hc connect ended");
        };
        child.stdout.on("end", gone);
        child.once("exit", gone);
        child.stdin.on("error", () => {}); // a dead child surfaces through "exit"
        child.once("error", (e: Error) => fail(`hc connect: ${e.message}`));

        send(Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: 0, method: "hello", params: { framed: true } }) + "\n"));
      });
    },
  };
}
