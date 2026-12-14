import assert from "node:assert/strict";
import { test } from "node:test";
import { applyTermFrame, fitFontSize, MAX_WATCH_RETRIES, retryAfterRefusal, shouldRetryWatch, termBytes, watchPlan } from "../src/dashboard/model.ts";
import type { ResultFrame, TermFrame } from "../../shared/protocol.ts";

test("Hidden page stops watching; visible again watches again", () => {
  const k = { host: "macbook", target: "t4x" };
  assert.deepEqual(watchPlan(null, { selected: k, visible: true }), { watch: k });
  assert.deepEqual(watchPlan(k, { selected: k, visible: false }), { unwatch: k });
  assert.deepEqual(watchPlan(null, { selected: k, visible: false }), {});
  assert.deepEqual(watchPlan(null, { selected: k, visible: true }), { watch: k });
});

test("switching or closing the panel unwatches the old session", () => {
  const a = { host: "macbook", target: "t4x" };
  const b = { host: "macmini", target: "t6" };
  assert.deepEqual(watchPlan(a, { selected: b, visible: true }), { unwatch: a, watch: b });
  assert.deepEqual(watchPlan(a, { selected: null, visible: true }), { unwatch: a });
  assert.deepEqual(watchPlan(a, { selected: { ...a }, visible: true }), {}, "same session: nothing to change");
});

// ---------- watch retry (a session created moments ago) ----------

const refused = (error: "target_not_allowed" | "watch_limit"): ResultFrame => ({ type: "result", id: "1", ok: false, error });

test("A just-created session refused as target_not_allowed is retried once its host lists it", () => {
  const k = { host: "macbook2", target: "t3h" };
  const retry = retryAfterRefusal(k, refused("target_not_allowed"), null);
  assert.deepEqual(retry, { ...k, left: MAX_WATCH_RETRIES });
  assert.equal(shouldRetryWatch(retry, k, null, false), false, "not listed yet (still a shell): wait");
  assert.equal(shouldRetryWatch(retry, k, null, true), true, "listed as Claude Code: watch again");
  assert.equal(shouldRetryWatch(retry, k, k, true), false, "already watching");
  assert.equal(shouldRetryWatch(retry, { host: "macbook2", target: "t9" }, null, true), false, "another session selected");
});

test("Other refusals are not retried, and retries stop when the budget is spent", () => {
  const k = { host: "macbook2", target: "t3h" };
  assert.equal(retryAfterRefusal(k, refused("watch_limit"), null), null);
  assert.equal(retryAfterRefusal(k, { type: "result", id: "1", ok: true, data: null }, null), null);
  // A refusal of the same session keeps the remaining budget; none left gives up.
  assert.deepEqual(retryAfterRefusal(k, refused("target_not_allowed"), { ...k, left: 1 }), { ...k, left: 1 });
  assert.equal(retryAfterRefusal(k, refused("target_not_allowed"), { ...k, left: 0 }), null);
  // Another session starts with a full budget.
  assert.deepEqual(retryAfterRefusal(k, refused("target_not_allowed"), { host: "macbook2", target: "t1", left: 0 }), { ...k, left: MAX_WATCH_RETRIES });
});

// ---------- term frames (xterm.js screen) ----------

const tf = (f: Partial<TermFrame>): TermFrame => ({ type: "term", host: "macbook", target: "t4x", seq: 1, cols: 154, rows: 41, data: "", ...f });

test("Reset frame starts the screen", () => {
  assert.deepEqual(applyTermFrame(null, tf({ seq: 1, reset: true, data: "UEFJTlQ=" })), {
    kind: "reset",
    next: { seq: 1, cols: 154, rows: 41 },
    resize: true,
  });
  // A reset is accepted whatever seq came before.
  assert.equal(applyTermFrame({ seq: 9, cols: 154, rows: 41 }, tf({ seq: 1, reset: true })).kind, "reset");
});

test("Frames in order are written", () => {
  assert.deepEqual(applyTermFrame({ seq: 3, cols: 154, rows: 41 }, tf({ seq: 4 })), {
    kind: "write",
    next: { seq: 4, cols: 154, rows: 41 },
    resize: false,
  });
});

test("Missed frame forces a reset", () => {
  assert.deepEqual(applyTermFrame({ seq: 3, cols: 154, rows: 41 }, tf({ seq: 5 })), { kind: "resync" });
  assert.deepEqual(applyTermFrame(null, tf({ seq: 2 })), { kind: "resync" }, "a frame before any reset");
});

test("Size change follows the terminal", () => {
  assert.deepEqual(applyTermFrame({ seq: 3, cols: 154, rows: 41 }, tf({ seq: 4, cols: 120, rows: 40 })), {
    kind: "write",
    next: { seq: 4, cols: 120, rows: 40 },
    resize: true,
  });
});

test("term data decodes from base64 to the raw bytes", () => {
  assert.deepEqual([...termBytes("G1sxbQ==")], [0x1b, 0x5b, 0x31, 0x6d]);
  assert.deepEqual([...termBytes("")], []);
});

test("the screen font fits the panel width, between 6 and 20 px", () => {
  // Spec example "automatic sizes": 0.6 em per column (monospace advance).
  assert.equal(fitFontSize(576, 80), 12, "fits exactly at 12");
  assert.equal(fitFontSize(768, 80), 16, "wider than 12 px allows; grows");
  assert.equal(fitFontSize(1200, 80), 20, "capped at 20");
  assert.ok(Math.abs(fitFontSize(400, 100) - 20 / 3) < 1e-9, "shrinks to fit (6.67)");
  assert.equal(fitFontSize(300, 200), 6, "never below 6; the screen scrolls sideways instead");
});

// ---------- stream-driven panel ----------

import { readFileSync } from "node:fs";

test("Answer an approval: the page never requests read, it relies on the live screen", () => {
  const main = readFileSync(new URL("../src/dashboard/main.ts", import.meta.url), "utf8");
  assert.doesNotMatch(main, /cmd\([^)]*["']read["']/, "no read command is sent");
  assert.doesNotMatch(main, /readScreen/, "no read-the-screen helper remains");
});

// ---------- mouse input on the live screen ----------

import { cellAt, clickEvents, mouseButton, scrollSteps } from "../src/dashboard/model.ts";

const grid = { left: 100, top: 50, cellWidth: 7, cellHeight: 14, cols: 154, rows: 41 };

test("Click while reporting is on", () => {
  // Column 10, row 5: x inside [100 + 9*7, 100 + 10*7), y inside [50 + 4*14, 50 + 5*14).
  const cell = cellAt(100 + 9 * 7 + 3, 50 + 4 * 14 + 2, grid);
  assert.deepEqual(cell, { col: 10, row: 5 });
  assert.deepEqual(clickEvents(true, cell, "left"), [
    { kind: "press", button: "left", col: 10, row: 5 },
    { kind: "release", button: "left", col: 10, row: 5 },
  ]);
});

test("cells outside the grid and unknown buttons send nothing", () => {
  assert.equal(cellAt(99, 60, grid), null);
  assert.equal(cellAt(100 + 154 * 7, 60, grid), null);
  assert.equal(cellAt(120, 50 + 41 * 14, grid), null);
  assert.deepEqual([mouseButton(0), mouseButton(1), mouseButton(2), mouseButton(3)], ["left", "middle", "right", null]);
  assert.deepEqual(clickEvents(true, null, "left"), []);
});

test("Wheel while reporting is off", () => {
  assert.deepEqual(clickEvents(false, { col: 1, row: 1 }, "left"), [], "no mouse command while reporting is off");
  // Scrolling down by two rows of wheel delta scrolls the local scrollback by 2.
  assert.deepEqual(scrollSteps(0, 28, 14), { kind: "wheel-down", count: 2, rest: 0 });
});

test("Swipe while reporting is on", () => {
  // An upward swipe of 3 rows moves content like scrolling down: 3 wheel-down steps.
  assert.deepEqual(scrollSteps(0, 3 * 14, 14), { kind: "wheel-down", count: 3, rest: 0 });
});

test("scroll steps keep the remainder between events and go both ways", () => {
  assert.deepEqual(scrollSteps(0, 10, 14), { kind: "wheel-down", count: 0, rest: 10 });
  assert.deepEqual(scrollSteps(10, 10, 14), { kind: "wheel-down", count: 1, rest: 6 });
  assert.deepEqual(scrollSteps(0, -30, 14), { kind: "wheel-up", count: 2, rest: -2 });
});

// ---------- screen font size control ----------

import { parseScreenFont, SCREEN_FONT_KEY, stepScreenFont } from "../src/dashboard/model.ts";

test("font size steps example table", () => {
  assert.equal(stepScreenFont(8.4, "A+"), 9);
  assert.equal(stepScreenFont(8.4, "A−"), 7);
  assert.equal(stepScreenFont(6, "A−"), 6);
  assert.equal(stepScreenFont(24, "A+"), 24);
  assert.equal(stepScreenFont(14, "自動"), "auto");
});

test("Stored choice restored", () => {
  assert.equal(SCREEN_FONT_KEY, "csr.screenFont");
  assert.equal(parseScreenFont("14"), 14);
  assert.equal(parseScreenFont('"auto"'), "auto");
  assert.equal(parseScreenFont("auto"), "auto");
});

test("Invalid stored value", () => {
  for (const v of ['"huge"', "huge", "5", "25", "9.5", "", null]) assert.equal(parseScreenFont(v), "auto", String(v));
  assert.equal(parseScreenFont("6"), 6);
  assert.equal(parseScreenFont("24"), 24);
});

// ---------- reading view ----------

import { paletteColor, readingLines, type ReadLine } from "../src/dashboard/model.ts";

const plain = (text: string, wrapped = false): ReadLine => ({ wrapped, runs: text ? [{ text }] : [] });
const texts = (lines: ReadLine[]) => lines.map((l) => l.runs.map((r) => r.text).join(""));

test("Continuation lines are joined", () => {
  assert.deepEqual(texts(readingLines([plain("abc"), plain("def  ", true), plain(""), plain("")])), ["abcdef"]);
});

test("lines to reading text example table", () => {
  assert.deepEqual(texts(readingLines([plain("a  "), plain("b")])), ["a", "b"]);
  assert.deepEqual(texts(readingLines([plain("x"), plain("", true), plain("y")])), ["x", "y"]);
});

test("palette colours example table", () => {
  assert.equal(paletteColor(196), "#ff0000");
  assert.equal(paletteColor(16), "#000000");
  assert.equal(paletteColor(231), "#ffffff");
  assert.equal(paletteColor(244), "#808080");
});

test("Colours are kept: styles survive joining and trimming, equal styles merge", () => {
  const red = { fg: "#ff0000", bg: "#123456" };
  const lines = readingLines([
    { wrapped: false, runs: [{ text: "R", ...red }, { text: "e", ...red }, { text: "d", bold: true }] },
    { wrapped: true, runs: [{ text: "!  ", italic: true, underline: true }] },
  ]);
  assert.deepEqual(lines, [
    {
      wrapped: false,
      runs: [
        { text: "Re", fg: "#ff0000", bg: "#123456" },
        { text: "d", bold: true },
        { text: "!", italic: true, underline: true },
      ],
    },
  ]);
});

// ---------- tall screen ----------

import { atBottom, splitSwipe } from "../src/dashboard/model.ts";

test("swipe split example table", () => {
  assert.deepEqual(splitSwipe(100, 0, 500), { area: 100, scrollback: 0 });
  assert.deepEqual(splitSwipe(100, 450, 500), { area: 50, scrollback: 50 });
  assert.deepEqual(splitSwipe(-100, 30, 500), { area: -30, scrollback: -70 });
  assert.deepEqual(splitSwipe(-100, 0, 0), { area: 0, scrollback: -100 });
});

test("Tall screen stays reachable: bottom detection keeps the screen pinned", () => {
  // 120 rows in a 40-row area: scrollHeight 1680, clientHeight 560.
  assert.equal(atBottom({ scrollTop: 1120, scrollHeight: 1680, clientHeight: 560 }), true);
  assert.equal(atBottom({ scrollTop: 1100, scrollHeight: 1680, clientHeight: 560 }), true, "within a few px counts");
  assert.equal(atBottom({ scrollTop: 400, scrollHeight: 1680, clientHeight: 560 }), false, "scrolled away");
  assert.equal(atBottom({ scrollTop: 0, scrollHeight: 300, clientHeight: 560 }), true, "fits: always at the bottom");
});

// ---------- followed position ----------

import { FOLLOW_GAP_ROWS, followedRow } from "../src/dashboard/model.ts";

/** `count` screen rows, non-blank exactly on the given 1-based inclusive ranges. */
function screenRows(count: number, ...filled: [number, number][]): string[] {
  const rows = Array.from({ length: count }, () => "");
  for (const [from, to] of filled) for (let r = from; r <= to; r++) rows[r - 1] = `row ${r}`;
  return rows;
}

test("followed position example table (1-based rows; result is the 0-based anchor or null for the bottom)", () => {
  // Every 5th row blank: single blank rows between paragraphs.
  const paragraphs = screenRows(120, [1, 120]).map((r, i) => ((i + 1) % 5 === 0 ? "" : r));
  const cases: { rows: string[]; view: number; want: number | null; note: string }[] = [
    { rows: screenRows(120, [2, 51], [116, 120]), view: 40, want: 50, note: "anchor 51 is out of view at the bottom: top row 12" },
    { rows: screenRows(120, [2, 51], [116, 120]), view: 80, want: null, note: "anchor 51 is in view at the bottom (rows 41–120)" },
    { rows: paragraphs, view: 40, want: null, note: "no run of 4 blank rows" },
    { rows: screenRows(120, [2, 60], [64, 120]), view: 40, want: null, note: "the blank run 61–63 is only 3 rows" },
    { rows: screenRows(120, [116, 120]), view: 40, want: null, note: "no non-blank row above the blank run" },
    { rows: screenRows(120, [2, 30], [35, 51], [116, 120]), view: 40, want: 50, note: "the lowest run (52–115) decides" },
    { rows: screenRows(41, [2, 10], [39, 41]), view: 50, want: null, note: "the whole screen fits" },
    { rows: screenRows(120, [1, 16]), view: 40, want: 15, note: "the trailing run 17–120 counts: top row 1" },
    { rows: screenRows(120, [1, 60]), view: 40, want: 59, note: "trailing run 61–120: top row 21" },
    { rows: screenRows(120, [1, 117]), view: 40, want: null, note: "the trailing run 118–120 is only 3 rows" },
  ];
  for (const c of cases) assert.equal(followedRow(c.rows, c.view), c.want, c.note);
});

test("followed position boundaries", () => {
  assert.equal(FOLLOW_GAP_ROWS, 4);
  // A blank run of exactly 4 rows (61–64) qualifies; anchor 60 is out of view (bottom shows 81–120).
  assert.equal(followedRow(screenRows(120, [2, 60], [65, 120]), 40), 59);
  // Anchor 81 is the first row in view at the bottom (rows 81–120): bottom.
  assert.equal(followedRow(screenRows(120, [2, 81], [116, 120]), 40), null);
  // Anchor 80 is one row above the bottom view: shown as the last row in view.
  assert.equal(followedRow(screenRows(120, [2, 80], [116, 120]), 40), 79);
  // Following new output: the anchor moves from 51 to 60.
  assert.equal(followedRow(screenRows(120, [2, 60], [116, 120]), 40), 59);
  // Rows of spaces count as blank (visibleRows trims trailing spaces, but be safe).
  const spaced = screenRows(120, [2, 51], [116, 120]).map((r) => (r === "" ? "   " : r));
  assert.equal(followedRow(spaced, 40), 50);
  // No usable view height (hidden panel): bottom.
  assert.equal(followedRow(screenRows(120, [2, 51], [116, 120]), 0), null);
  assert.equal(followedRow([], 40), null);
});

test("Short conversation in a tall screen stays in view: t54's screen (issue #5)", () => {
  // `hc read t54` on macbook2, 2026-12-14: 200×120, conversation in rows 2–51, input box in 116–120.
  const text = readFileSync(new URL("./fixtures/screen-short-conversation.txt", import.meta.url), "utf8");
  const rows = text.replace(/\n$/, "").split("\n");
  assert.equal(rows.length, 120);
  assert.equal(followedRow(rows, 40), 50, "rows 12–51 in view (1-based)");
  assert.equal(followedRow(rows, 80), null, "row 51 is in view at the bottom");
});

test("Fresh session in a tall screen stays in view: t70's screen", () => {
  // Dashboard-created session t70 on macbook, 2026-12-14: the dashboard's emulator showed 120 rows with
  // content only in rows 1–16 (banner, one exchange, input box, status lines) and blank rows 17–120.
  const text = readFileSync(new URL("./fixtures/screen-fresh-session.txt", import.meta.url), "utf8");
  const rows = text.replace(/\n$/, "").split("\n");
  assert.equal(rows.length, 120);
  assert.equal(followedRow(rows, 40), 15, "rows 1–16 in view: the last content row is row 16");
});

import { followScrollTop, stillFollowing } from "../src/dashboard/model.ts";

test("followed position as the screen area's scrollTop", () => {
  // 120 rows of 14 px, cells start 12 px into the area's content, area shows 560 px (40 rows).
  const m = { cellsTop: 12, cellHeight: 14, clientHeight: 560, scrollHeight: 12 + 120 * 14 + 12 };
  // Anchor row 50 (0-based) as the last row in view: its bottom edge 12 + 51 × 14 = 726, minus 560.
  assert.equal(followScrollTop(50, m), 166);
  // Bottom: scrollHeight − clientHeight = 1704 − 560.
  assert.equal(followScrollTop(null, m), 1144);
  // An anchor near the top clamps to 0.
  assert.equal(followScrollTop(10, m), 0);
  // No usable cell or area height (hidden panel): the bottom, as before this change.
  assert.equal(followScrollTop(50, { ...m, cellHeight: 0 }), 1144);
  assert.equal(followScrollTop(50, { ...m, clientHeight: 0 }), 1704);
});

test("Owner scrolled away: following continues only at the followed position or the bottom", () => {
  const area = (scrollTop: number) => ({ scrollTop, scrollHeight: 1704, clientHeight: 560 });
  assert.equal(stillFollowing(area(166), 166), true, "at the followed position");
  assert.equal(stillFollowing(area(190), 166), true, "within the 40 px slack");
  assert.equal(stillFollowing(area(100), 166), false, "scrolled up away");
  assert.equal(stillFollowing(area(600), 166), false, "scrolled down, not yet at the bottom");
  assert.equal(stillFollowing(area(1144), 166), true, "back at the bottom resumes following");
});

// ---------- verify/review follow-ups ----------

import { mouseAllowed, releaseCell, serializeScreenFont, stepEvents, wheelInput } from "../src/dashboard/model.ts";

test("No mouse in the reading view", () => {
  assert.equal(mouseAllowed(true, true), false, "reading view on, reporting on: nothing is sent");
  assert.equal(mouseAllowed(true, false), true);
  assert.equal(mouseAllowed(false, false), false);
  assert.deepEqual(wheelInput({ reporting: true, reading: true, acc: 0, deltaPx: 28, cellHeight: 14, cell: { col: 3, row: 3 } }).events, []);
});

test("Wheel while reporting is off: local scroll, no mouse command", () => {
  assert.deepEqual(wheelInput({ reporting: false, reading: false, acc: 5, deltaPx: 28, cellHeight: 14, cell: { col: 3, row: 3 } }), { events: [], local: true, rest: 0 });
  const on = wheelInput({ reporting: true, reading: false, acc: 0, deltaPx: 30, cellHeight: 14, cell: { col: 3, row: 7 } });
  assert.deepEqual(on, {
    events: [
      { kind: "wheel-down", button: "left", col: 3, row: 7 },
      { kind: "wheel-down", button: "left", col: 3, row: 7 },
    ],
    local: false,
    rest: 2,
  });
});

test("Swipe while reporting is on: 3 wheel-down commands at column 4", () => {
  const step = scrollSteps(0, 3 * 14, 14);
  const events = stepEvents(step.kind, step.count, { col: 4, row: 20 });
  assert.equal(events.length, 3);
  for (const e of events) assert.deepEqual(e, { kind: "wheel-down", button: "left", col: 4, row: 20 });
});

test("Release outside the screen is sent at the last press", () => {
  assert.deepEqual(releaseCell(null, { col: 10, row: 5 }), { col: 10, row: 5 });
  assert.deepEqual(releaseCell({ col: 11, row: 6 }, { col: 10, row: 5 }), { col: 11, row: 6 });
  assert.equal(releaseCell(null, null), null);
});

test("Larger from automatic stores 9", () => {
  const next = stepScreenFont(8.4, "A+");
  assert.equal(serializeScreenFont(next), "9");
  assert.equal(parseScreenFont(serializeScreenFont(next)), 9);
  assert.equal(parseScreenFont(serializeScreenFont("auto")), "auto");
});

// ---------- term-stream-followups ----------

import { lineKey, reuseLines, tapEvents } from "../src/dashboard/model.ts";

test("reading view reuse: unchanged, appended, shifted, changed", () => {
  assert.deepEqual(reuseLines(["a", "b", "c"], ["a", "b", "c"]), [0, 1, 2], "unchanged: all reused in place");
  assert.deepEqual(reuseLines(["a", "b", "c"], ["a", "b", "c", "d"]), [0, 1, 2, -1], "one appended line");
  assert.deepEqual(reuseLines(["a", "b", "c", "d"], ["c", "d", "e", "f"]), [2, 3, -1, -1], "history limit dropped 2 lines");
  assert.deepEqual(reuseLines(["a", "b", "c"], ["a", "X", "c"]), [0, -1, 2], "only the changed line is rebuilt");
  assert.deepEqual(reuseLines([], ["a"]), [-1]);
  assert.deepEqual(reuseLines(["a"], []), []);
});

test("line keys differ by text and by style", () => {
  const plain = { wrapped: false, runs: [{ text: "ok" }] };
  assert.equal(lineKey(plain), lineKey({ wrapped: false, runs: [{ text: "ok" }] }));
  assert.notEqual(lineKey(plain), lineKey({ wrapped: false, runs: [{ text: "ok", bold: true }] }));
  assert.notEqual(lineKey(plain), lineKey({ wrapped: false, runs: [{ text: "ok!" }] }));
});

test("tap decision: No mouse in the reading view", () => {
  const cell = { col: 7, row: 3 };
  assert.deepEqual(tapEvents({ moved: false, reporting: true, reading: false, cell }), [
    { kind: "press", button: "left", col: 7, row: 3 },
    { kind: "release", button: "left", col: 7, row: 3 },
  ]);
  assert.deepEqual(tapEvents({ moved: false, reporting: false, reading: false, cell }), [], "reporting off");
  assert.deepEqual(tapEvents({ moved: false, reporting: true, reading: true, cell }), [], "reading view on");
  assert.deepEqual(tapEvents({ moved: true, reporting: true, reading: false, cell }), [], "a swipe is not a tap");
});
