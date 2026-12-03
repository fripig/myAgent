import { test } from "node:test";
import assert from "node:assert/strict";
import { MouseModeTracker, encodeMouse } from "../src/mouse.ts";
import type { MouseEvent } from "../../shared/protocol.ts";

const ESC = "\x1b";
const size = { cols: 154, rows: 41 };

function tracker(...chunks: string[]): MouseModeTracker {
  const t = new MouseModeTracker();
  for (const c of chunks) t.feed(Buffer.from(c, "latin1"));
  return t;
}

function bytes(b: Buffer | null): string | null {
  return b === null ? null : b.toString("latin1");
}

test("SGR click", () => {
  const t = tracker(`${ESC}[?1000h${ESC}[?1006h`);
  const out = encodeMouse({ kind: "press", button: "left", col: 10, row: 5 }, t.modes, size);
  assert.equal(bytes(out), `${ESC}[<0;10;5M`);
});

test("encodings table from the spec", () => {
  const sgr = tracker(`${ESC}[?1000h${ESC}[?1006h`).modes;
  const x10 = tracker(`${ESC}[?1000h`).modes;
  const cases: [typeof sgr, MouseEvent, string][] = [
    [sgr, { kind: "release", button: "left", col: 10, row: 5 }, `${ESC}[<0;10;5m`],
    [sgr, { kind: "wheel-down", button: "left", col: 3, row: 7 }, `${ESC}[<65;3;7M`],
    [x10, { kind: "press", button: "right", col: 1, row: 1 }, `${ESC}[M` + String.fromCharCode(34, 33, 33)],
    [x10, { kind: "release", button: "left", col: 2, row: 3 }, `${ESC}[M` + String.fromCharCode(35, 34, 35)],
  ];
  for (const [modes, ev, want] of cases) assert.equal(bytes(encodeMouse(ev, modes, size)), want, JSON.stringify(ev));
});

test("other buttons and wheel-up", () => {
  const sgr = tracker(`${ESC}[?1000;1006h`).modes;
  assert.equal(bytes(encodeMouse({ kind: "press", button: "middle", col: 1, row: 1 }, sgr, size)), `${ESC}[<1;1;1M`);
  assert.equal(bytes(encodeMouse({ kind: "press", button: "right", col: 1, row: 1 }, sgr, size)), `${ESC}[<2;1;1M`);
  assert.equal(bytes(encodeMouse({ kind: "wheel-up", button: "right", col: 4, row: 2 }, sgr, size)), `${ESC}[<64;4;2M`);
});

test("Mouse reporting off: never set, or reset", () => {
  assert.equal(encodeMouse({ kind: "press", button: "left", col: 1, row: 1 }, tracker("plain text").modes, size), null);
  assert.equal(encodeMouse({ kind: "press", button: "left", col: 1, row: 1 }, tracker(`${ESC}[?1006h`).modes, size), null);
  const t = tracker(`${ESC}[?1000h${ESC}[?1006h`, `${ESC}[?1000l`);
  assert.equal(encodeMouse({ kind: "press", button: "left", col: 1, row: 1 }, t.modes, size), null);
});

test("modes 1002 and 1003 also enable reporting", () => {
  for (const m of [1002, 1003]) {
    const out = encodeMouse({ kind: "press", button: "left", col: 1, row: 1 }, tracker(`${ESC}[?${m}h${ESC}[?1006h`).modes, size);
    assert.equal(bytes(out), `${ESC}[<0;1;1M`, String(m));
  }
});

test("a reset of one tracking mode keeps the other enabled", () => {
  const t = tracker(`${ESC}[?1000;1002h`, `${ESC}[?1002l`);
  assert.equal(t.modes.report, true);
});

test("Position outside the screen", () => {
  const modes = tracker(`${ESC}[?1000;1006h`).modes;
  for (const [col, row] of [
    [155, 1],
    [1, 42],
    [0, 1],
    [1, 0],
    [1.5, 1],
  ]) {
    assert.equal(encodeMouse({ kind: "press", button: "left", col: col!, row: row! }, modes, size), null, `${col},${row}`);
  }
  assert.notEqual(encodeMouse({ kind: "press", button: "left", col: 154, row: 41 }, modes, size), null);
});

test("Legacy encoding beyond its range", () => {
  const modes = tracker(`${ESC}[?1000h`).modes;
  const wide = { cols: 240, rows: 50 };
  assert.equal(encodeMouse({ kind: "press", button: "left", col: 230, row: 1 }, modes, wide), null);
  assert.notEqual(encodeMouse({ kind: "press", button: "left", col: 223, row: 1 }, modes, wide), null);
  const sgr = tracker(`${ESC}[?1000;1006h`).modes;
  assert.equal(bytes(encodeMouse({ kind: "press", button: "left", col: 230, row: 1 }, sgr, wide)), `${ESC}[<0;230;1M`);
});

test("unknown kind or button is refused", () => {
  const modes = tracker(`${ESC}[?1000;1006h`).modes;
  assert.equal(encodeMouse({ kind: "drag", button: "left", col: 1, row: 1 } as unknown as MouseEvent, modes, size), null);
  assert.equal(encodeMouse({ kind: "press", button: "back", col: 1, row: 1 } as unknown as MouseEvent, modes, size), null);
});

test("a mode change split across two chunks is tracked", () => {
  const t = tracker(`${ESC}[?10`, `00h${ESC}`, `[?1006h`);
  assert.deepEqual(t.modes, { report: true, sgr: true });
});

test("full reset clears modes; other private modes are ignored", () => {
  const t = tracker(`${ESC}[?1000;1006h${ESC}[?25l${ESC}[?1049h`);
  assert.deepEqual(t.modes, { report: true, sgr: true });
  t.feed(Buffer.from(`${ESC}c`, "latin1"));
  assert.deepEqual(t.modes, { report: false, sgr: false });
});

test("the recorded first paint resets modes, and its later output sets them", () => {
  // From agent/test/fixtures/hc-attach-framed.bin: the first paint resets, the shell then prints the set sequence.
  const t = tracker(`${ESC}[?1000h`, `\x18${ESC}[!p${ESC}[?9l${ESC}[?1000l${ESC}[?1002l${ESC}[?1003l${ESC}[?1006l`);
  assert.deepEqual(t.modes, { report: false, sgr: false });
  t.feed(Buffer.from(`${ESC}[3J${ESC}[H${ESC}[2J${ESC}[?1000h${ESC}[?1006h`, "latin1"));
  assert.deepEqual(t.modes, { report: true, sgr: true });
});
