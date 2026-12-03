// Mouse input for a watched terminal (design: "Agent-built mouse sequences from structured events").
// The page sends `{ kind, button, col, row }`; the agent follows the mouse modes the program set in
// the stream it forwards and builds the escape sequence itself, so no byte from the page reaches a
// terminal.

import { MOUSE_BUTTONS, MOUSE_KINDS, type MouseEvent } from "../../shared/protocol.ts";

export interface MouseModes {
  /** Mouse reporting is on: DEC private mode 1000, 1002 or 1003 is set. */
  report: boolean;
  /** SGR encoding (mode 1006) is set. */
  sgr: boolean;
}

const TRACKING_MODES = [1000, 1002, 1003];
const SGR_MODE = 1006;
const TRACKED = new Set([...TRACKING_MODES, SGR_MODE]);
/** Longest CSI parameter string kept; anything longer is not a mode change we act on. */
const MAX_PARAMS = 64;

type State = "ground" | "esc" | "csi";

/**
 * Follows `ESC [ ? Pm ; Pm h` / `l` and `ESC c` across output chunks. The state machine keeps
 * its place between `feed` calls, so a sequence split across chunks is still seen.
 */
export class MouseModeTracker {
  private readonly set = new Set<number>();
  private state: State = "ground";
  private params = "";
  private isPrivate = false;
  private overflow = false;

  get modes(): MouseModes {
    return { report: TRACKING_MODES.some((m) => this.set.has(m)), sgr: this.set.has(SGR_MODE) };
  }

  feed(chunk: Uint8Array): void {
    for (const b of chunk) this.step(b);
  }

  private step(b: number): void {
    if (this.state === "ground") {
      if (b === 0x1b) this.state = "esc";
      return;
    }
    if (this.state === "esc") {
      if (b === 0x5b /* [ */) {
        this.state = "csi";
        this.params = "";
        this.isPrivate = false;
        this.overflow = false;
      } else if (b === 0x63 /* c: full reset */) {
        this.set.clear();
        this.state = "ground";
      } else {
        this.state = b === 0x1b ? "esc" : "ground";
      }
      return;
    }
    // CSI: parameter and intermediate bytes until a final byte in 0x40–0x7e.
    if (b === 0x1b) {
      this.state = "esc";
      return;
    }
    if (b >= 0x40 && b <= 0x7e) {
      if (this.isPrivate && !this.overflow && (b === 0x68 /* h */ || b === 0x6c) /* l */) this.apply(b === 0x68);
      this.state = "ground";
      return;
    }
    if (b === 0x3f /* ? */ && this.params === "" && !this.isPrivate) {
      this.isPrivate = true;
      return;
    }
    if (b < 0x20 || b > 0x3f) {
      // Not a parameter byte (intermediates and C0 controls): this is no mode change we act on.
      this.overflow = true;
      return;
    }
    if (this.params.length >= MAX_PARAMS) this.overflow = true;
    else this.params += String.fromCharCode(b);
  }

  private apply(on: boolean): void {
    for (const p of this.params.split(";")) {
      if (!/^\d+$/.test(p)) continue;
      const mode = Number(p);
      if (!TRACKED.has(mode)) continue;
      if (on) this.set.add(mode);
      else this.set.delete(mode);
    }
  }
}

const BUTTON_CODE: Record<MouseEvent["button"], number> = { left: 0, middle: 1, right: 2 };
const WHEEL_CODE: Partial<Record<MouseEvent["kind"], number>> = { "wheel-up": 64, "wheel-down": 65 };
/** Largest column or row the legacy (X10) encoding can carry: 255 - 32. */
const LEGACY_MAX = 223;

function inRange(n: unknown, max: number): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= max;
}

/**
 * The bytes to write for `ev`, or null when it must be refused: reporting off, unknown kind or
 * button, a position outside `size`, or beyond 223 without SGR encoding.
 */
export function encodeMouse(ev: MouseEvent, modes: MouseModes, size: { cols: number; rows: number }): Buffer | null {
  if (!modes.report) return null;
  if (!(MOUSE_KINDS as readonly unknown[]).includes(ev?.kind)) return null;
  const wheel = WHEEL_CODE[ev.kind];
  if (wheel === undefined && !(MOUSE_BUTTONS as readonly unknown[]).includes(ev.button)) return null;
  if (!inRange(ev.col, size.cols) || !inRange(ev.row, size.rows)) return null;

  const code = wheel ?? BUTTON_CODE[ev.button];
  if (modes.sgr) {
    const final = ev.kind === "release" ? "m" : "M";
    return Buffer.from(`\x1b[<${code};${ev.col};${ev.row}${final}`, "latin1");
  }
  if (ev.col > LEGACY_MAX || ev.row > LEGACY_MAX) return null;
  const legacy = ev.kind === "release" ? 3 : code;
  return Buffer.from([0x1b, 0x5b, 0x4d, 32 + legacy, 32 + ev.col, 32 + ev.row]);
}
