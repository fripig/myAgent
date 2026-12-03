// Keeps the last known record of every local terminal, folds `hc events --json` lines into it,
// and emits throttled `status` frames: only on a visible change, at most once per terminal per second.

import type { SnapshotFrame, StatusFrame, Terminal } from "../../shared/protocol.ts";
import type { HcTerminalRecord } from "./hc.ts";
import { applyStatus, isLocal, toTerminal } from "./terminals.ts";

export const STATUS_MIN_INTERVAL_MS = 1000;

export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
};

/** Fields whose change is worth a `status` frame. */
function fingerprint(t: Terminal): string {
  return JSON.stringify([t.status, t.statusMsg ?? "", t.where ?? "", t.state]);
}

interface EventLine {
  // First line of `hc events --json`: a full snapshot.
  terminals?: HcTerminalRecord[];
  // Later lines: JSON-RPC notifications.
  params?: { type?: string; terminal?: string; data?: Record<string, unknown> };
}

export class StatusTracker {
  private terminals = new Map<string, Terminal>();
  private lastSent = new Map<string, { at: number; fp: string }>();
  private pending = new Map<string, unknown>();
  private readonly emit: (frame: StatusFrame) => void;
  private readonly onUnknownTerminal: () => void;
  private readonly clock: Clock;

  /**
   * @param emit receives each throttled status frame
   * @param onUnknownTerminal called when an event names a terminal not in the last snapshot
   *   (a new terminal, or one whose `where`/`agent` we have not seen); the caller refreshes the snapshot
   */
  constructor(emit: (frame: StatusFrame) => void, onUnknownTerminal: () => void, clock: Clock = realClock) {
    this.emit = emit;
    this.onUnknownTerminal = onUnknownTerminal;
    this.clock = clock;
  }

  /** Replace the known set from `hc ls`/`hc get` records and return the snapshot frame to send. */
  setSnapshot(records: HcTerminalRecord[]): SnapshotFrame {
    const next = new Map<string, Terminal>();
    for (const r of records) {
      if (typeof r.address !== "string" || !isLocal(r.address)) continue;
      next.set(r.address, toTerminal(r));
    }
    this.terminals = next;
    const now = this.clock.now();
    // A snapshot tells the hub everything: later status frames compare against it.
    this.lastSent = new Map([...next].map(([a, t]) => [a, { at: now, fp: fingerprint(t) }]));
    for (const h of this.pending.values()) this.clock.clearTimeout(h);
    this.pending.clear();
    return { type: "snapshot", terminals: [...next.values()], at: now };
  }

  get(address: string): Terminal | undefined {
    return this.terminals.get(address);
  }

  /** Feed one line of `hc events --json` output. */
  onEventLine(line: string): void {
    let ev: EventLine;
    try {
      ev = JSON.parse(line) as EventLine;
    } catch {
      return;
    }
    if (Array.isArray(ev.terminals)) {
      // The stream's opening snapshot: a cheap way to pick up terminals created meanwhile.
      if (ev.terminals.some((r) => typeof r.address === "string" && isLocal(r.address) && !this.terminals.has(r.address))) {
        this.onUnknownTerminal();
      }
      return;
    }
    const p = ev.params;
    if (!p || typeof p.terminal !== "string" || !isLocal(p.terminal)) return;
    const t = this.terminals.get(p.terminal);
    if (!t) {
      this.onUnknownTerminal();
      return;
    }
    const data = p.data ?? {};
    if (p.type === "status" && "status" in data) {
      applyStatus(t, data.status);
    } else if (p.type === "turn" && typeof data.turn === "number") {
      t.turn = data.turn;
    } else if (typeof data.state === "string" && p.type !== "turn") {
      // Lifecycle events (finished, exited, …) carry the terminal's own state.
      t.state = data.state;
    } else {
      return;
    }
    this.schedule(p.terminal);
  }

  private schedule(address: string): void {
    if (this.pending.has(address)) return; // the pending send will pick up the latest record
    const last = this.lastSent.get(address);
    const wait = last ? Math.max(0, last.at + STATUS_MIN_INTERVAL_MS - this.clock.now()) : 0;
    if (wait === 0) {
      this.flush(address);
      return;
    }
    this.pending.set(
      address,
      this.clock.setTimeout(() => {
        this.pending.delete(address);
        this.flush(address);
      }, wait),
    );
  }

  private flush(address: string): void {
    const t = this.terminals.get(address);
    if (!t) return;
    const fp = fingerprint(t);
    const last = this.lastSent.get(address);
    if (last && last.fp === fp) return;
    const now = this.clock.now();
    this.lastSent.set(address, { at: now, fp });
    this.emit({ type: "status", terminal: { ...t }, at: now });
  }

  dispose(): void {
    for (const h of this.pending.values()) this.clock.clearTimeout(h);
    this.pending.clear();
  }
}
