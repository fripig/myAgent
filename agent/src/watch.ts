// Screen watch: while a browser holds a lease on a terminal, read its visible screen every
// LIMITS.screenPollMs and send only the lines that changed (design: "Agent-side screen diff with
// watch leases"). Leases expire unless renewed, so a closed tab needs no cleanup message.

import { LIMITS, type ScreenFrame } from "../../shared/protocol.ts";
import { realClock, type Clock } from "./status.ts";

interface Lease {
  origin: string;
  target: string;
  expiresAt: number;
  seq: number;
  /** Lines of the last frame sent; null until the first (full) frame. */
  sent: string[] | null;
}

/** Split screen text into lines, dropping the empty line after a final newline. */
export function toLines(text: string): string[] {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** `[index, text]` for every index of `next` whose text differs from `prev`. */
export function changedLines(prev: readonly string[], next: readonly string[]): [number, string][] {
  const out: [number, string][] = [];
  next.forEach((line, i) => {
    if (prev[i] !== line) out.push([i, line]);
  });
  return out;
}

export class ScreenWatcher {
  private readonly leases = new Map<string, Lease>();
  private timer: unknown = null;
  private polling = false;

  private readonly readScreen: (target: string) => Promise<string>;
  private readonly emit: (frame: ScreenFrame) => void;
  private readonly clock: Clock;

  constructor(readScreen: (target: string) => Promise<string>, emit: (frame: ScreenFrame) => void, clock: Clock = realClock) {
    this.readScreen = readScreen;
    this.emit = emit;
    this.clock = clock;
  }

  /** Start or renew a lease. A renewal keeps the lease's `seq`; a new lease starts with a full frame. */
  watch(origin: string, target: string): "ok" | "watch_limit" {
    const key = `${origin}\n${target}`;
    const existing = this.leases.get(key);
    const expiresAt = this.clock.now() + LIMITS.watchLeaseMs;
    if (existing) {
      existing.expiresAt = expiresAt;
    } else {
      if (this.leases.size >= LIMITS.maxWatches) return "watch_limit";
      this.leases.set(key, { origin, target, expiresAt, seq: 0, sent: null });
    }
    this.schedule();
    return "ok";
  }

  unwatch(origin: string, target: string): void {
    this.leases.delete(`${origin}\n${target}`);
    if (this.leases.size === 0) this.stop();
  }

  /** Drop every lease and stop polling (agent shutdown or hub disconnect). */
  stop(): void {
    this.leases.clear();
    if (this.timer !== null) this.clock.clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    if (this.timer !== null || this.polling || this.leases.size === 0) return;
    this.timer = this.clock.setTimeout(() => {
      this.timer = null;
      void this.poll();
    }, LIMITS.screenPollMs);
  }

  private async poll(): Promise<void> {
    this.polling = true;
    try {
      const now = this.clock.now();
      for (const [key, lease] of this.leases) if (lease.expiresAt <= now) this.leases.delete(key);

      // One read per target, however many browsers watch it.
      const targets = new Set([...this.leases.values()].map((l) => l.target));
      const screens = new Map<string, string[] | null>();
      await Promise.all(
        [...targets].map(async (t) => {
          try {
            screens.set(t, toLines(await this.readScreen(t)));
          } catch {
            screens.set(t, null);
          }
        }),
      );

      for (const [key, lease] of this.leases) {
        const lines = screens.get(lease.target);
        if (lines === undefined) continue; // leased during this poll; read next time
        if (lines === null) {
          this.leases.delete(key); // the terminal is gone or hc failed: end the lease
          continue;
        }
        if (lease.sent === null) {
          lease.sent = lines;
          this.emit({ type: "screen", origin: lease.origin, target: lease.target, seq: ++lease.seq, full: lines });
          continue;
        }
        const changes = changedLines(lease.sent, lines);
        if (changes.length === 0 && lines.length === lease.sent.length) continue;
        lease.sent = lines;
        this.emit({ type: "screen", origin: lease.origin, target: lease.target, seq: ++lease.seq, changes, length: lines.length });
      }
    } finally {
      this.polling = false;
      this.schedule();
    }
  }
}
