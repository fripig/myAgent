// Screen watch: while a browser holds a lease on a terminal, stream that terminal's raw output to it
// (design: "One attach stream per watch lease", "term frame with base64 data, batched every 50 ms").
// Each lease attaches through `hc connect` at the terminal's own size, so watching never resizes the
// terminal on the computer. Leases expire unless renewed, so a closed tab needs no cleanup message.

import { LIMITS, type MouseEvent, type TermFrame } from "../../shared/protocol.ts";
import type { AttachStream, Attacher } from "./attach.ts";
import { encodeMouse, MouseModeTracker } from "./mouse.ts";
import { realClock, type Clock } from "./status.ts";

export interface TermWatcherDeps {
  /** The terminal's current size (`hc get`). */
  getSize(target: string): Promise<{ cols: number; rows: number }>;
  attacher: Attacher;
  emit(frame: TermFrame): void;
  clock?: Clock;
}

interface Lease {
  origin: string;
  target: string;
  /** Null while the attach is still opening. */
  stream: AttachStream | null;
  ended: boolean;
  seq: number;
  cols: number;
  rows: number;
  pending: Buffer[];
  sizeChanged: boolean;
  flushTimer: unknown;
  expiryTimer: unknown;
  modes: MouseModeTracker;
}

const key = (origin: string, target: string) => `${origin}\n${target}`;

export class TermWatcher {
  private readonly leases = new Map<string, Lease>();
  private readonly deps: TermWatcherDeps;
  private readonly clock: Clock;

  constructor(deps: TermWatcherDeps) {
    this.deps = deps;
    this.clock = deps.clock ?? realClock;
  }

  /**
   * Start or renew a lease. A renewal keeps the stream and its `seq`; a new lease attaches and its
   * first frame carries `reset`. Rejects (with the attach's or size read's error) when it cannot start.
   */
  async watch(origin: string, target: string): Promise<"ok" | "watch_limit"> {
    const existing = this.leases.get(key(origin, target));
    if (existing) {
      this.renew(existing);
      return "ok";
    }
    if (this.leases.size >= LIMITS.maxWatches) return "watch_limit";

    const lease: Lease = {
      origin,
      target,
      stream: null,
      ended: false,
      seq: 0,
      cols: 0,
      rows: 0,
      pending: [],
      sizeChanged: false,
      flushTimer: null,
      expiryTimer: null,
      modes: new MouseModeTracker(),
    };
    this.leases.set(key(origin, target), lease);
    this.renew(lease);
    try {
      const size = await this.deps.getSize(target);
      if (lease.ended) return "ok";
      lease.cols = size.cols;
      lease.rows = size.rows;
      const stream = await this.deps.attacher.attach(
        target,
        { cols: size.cols, rows: size.rows, history: LIMITS.readHistoryLines },
        {
          onData: (bytes) => this.onData(lease, bytes),
          onClose: () => this.end(lease),
        },
      );
      if (lease.ended) stream.close();
      else lease.stream = stream;
      return "ok";
    } catch (err) {
      this.end(lease);
      throw err;
    }
  }

  unwatch(origin: string, target: string): void {
    const lease = this.leases.get(key(origin, target));
    if (lease) this.end(lease);
  }

  /** Drop every lease and close every stream (agent shutdown or hub disconnect). */
  stop(): void {
    for (const lease of [...this.leases.values()]) this.end(lease);
  }

  /** Feed one line of `hc events --json`; `size` events update the leases on that terminal. */
  onEventLine(line: string): void {
    let msg: { params?: { type?: unknown; terminal?: unknown; data?: { cols?: unknown; rows?: unknown } } };
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    const p = msg?.params;
    if (p?.type !== "size" || typeof p.terminal !== "string") return;
    const cols = p.data?.cols;
    const rows = p.data?.rows;
    if (typeof cols !== "number" || typeof rows !== "number") return;
    for (const lease of this.leases.values()) {
      if (lease.target !== p.terminal || lease.ended) continue;
      if (lease.cols === cols && lease.rows === rows) continue;
      lease.cols = cols;
      lease.rows = rows;
      lease.sizeChanged = true;
      this.scheduleFlush(lease);
    }
  }

  /**
   * Write a mouse event to the caller's own lease stream, encoded for the modes the program set
   * (design: "Agent-built mouse sequences from structured events"). Anything else is refused.
   */
  mouse(origin: string, target: string, ev: MouseEvent): "ok" | "mouse_not_allowed" {
    const lease = this.leases.get(key(origin, target));
    if (!lease || lease.ended || !lease.stream) return "mouse_not_allowed";
    if (!ev || typeof ev !== "object") return "mouse_not_allowed";
    const bytes = encodeMouse(ev, lease.modes.modes, { cols: lease.cols, rows: lease.rows });
    if (!bytes) return "mouse_not_allowed";
    lease.stream.write(bytes);
    return "ok";
  }

  private renew(lease: Lease): void {
    if (lease.expiryTimer !== null) this.clock.clearTimeout(lease.expiryTimer);
    lease.expiryTimer = this.clock.setTimeout(() => this.end(lease), LIMITS.watchLeaseMs);
  }

  private onData(lease: Lease, bytes: Buffer): void {
    if (lease.ended) return;
    lease.modes.feed(bytes);
    lease.pending.push(bytes);
    this.scheduleFlush(lease);
  }

  private scheduleFlush(lease: Lease): void {
    if (lease.flushTimer !== null) return;
    lease.flushTimer = this.clock.setTimeout(() => {
      lease.flushTimer = null;
      this.flush(lease);
    }, LIMITS.termFlushMs);
  }

  private flush(lease: Lease): void {
    if (lease.ended) return;
    const out = Buffer.concat(lease.pending);
    lease.pending = [];
    // The first frame always carries the first paint: before it, a size change alone waits (the
    // first frame reports the latest size anyway).
    if (out.length === 0 && (!lease.sizeChanged || lease.seq === 0)) return;
    lease.sizeChanged = false;
    const parts: Buffer[] = [];
    for (let at = 0; at < out.length; at += LIMITS.termMaxBytes) parts.push(out.subarray(at, at + LIMITS.termMaxBytes));
    if (parts.length === 0) parts.push(out);
    for (const part of parts) {
      const frame: TermFrame = { type: "term", origin: lease.origin, target: lease.target, seq: ++lease.seq, cols: lease.cols, rows: lease.rows, data: part.toString("base64") };
      if (frame.seq === 1) frame.reset = true;
      this.deps.emit(frame);
    }
  }

  private end(lease: Lease): void {
    if (lease.ended) return;
    lease.ended = true;
    if (lease.flushTimer !== null) this.clock.clearTimeout(lease.flushTimer);
    if (lease.expiryTimer !== null) this.clock.clearTimeout(lease.expiryTimer);
    lease.pending = [];
    lease.stream?.close();
    lease.stream = null;
    if (this.leases.get(key(lease.origin, lease.target)) === lease) this.leases.delete(key(lease.origin, lease.target));
  }
}
