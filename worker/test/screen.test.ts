import assert from "node:assert/strict";
import { test } from "node:test";
import { applyScreenFrame, composeScreen, watchPlan } from "../src/dashboard/model.ts";

test("Apply changed lines", () => {
  const live = { seq: 1, lines: ["a", "b", "c"] };
  assert.deepEqual(applyScreenFrame(live, { type: "screen", target: "t4x", seq: 2, changes: [[1, "B"]], length: 3 }), {
    seq: 2,
    lines: ["a", "B", "c"],
  });
  assert.deepEqual(live.lines, ["a", "b", "c"], "input is not mutated");
});

test("Screen gets shorter, and longer", () => {
  assert.deepEqual(applyScreenFrame({ seq: 2, lines: ["a", "b", "c"] }, { type: "screen", target: "t", seq: 3, changes: [], length: 2 }), {
    seq: 3,
    lines: ["a", "b"],
  });
  assert.deepEqual(applyScreenFrame({ seq: 3, lines: ["a"] }, { type: "screen", target: "t", seq: 4, changes: [[2, "c"]], length: 3 }), {
    seq: 4,
    lines: ["a", "", "c"],
  });
});

test("a full frame replaces the live lines whatever came before", () => {
  assert.deepEqual(applyScreenFrame(null, { type: "screen", target: "t", seq: 1, full: ["x", "y"] }), { seq: 1, lines: ["x", "y"] });
  assert.deepEqual(applyScreenFrame({ seq: 9, lines: ["q"] }, { type: "screen", target: "t", seq: 1, full: ["z"] }), { seq: 1, lines: ["z"] });
});

test("Missed frame forces a full refresh", () => {
  assert.equal(applyScreenFrame({ seq: 3, lines: ["a"] }, { type: "screen", target: "t", seq: 5, changes: [], length: 1 }), "resync");
  assert.equal(applyScreenFrame(null, { type: "screen", target: "t", seq: 2, changes: [], length: 1 }), "resync");
});

test("history above, live screen replacing the last lines", () => {
  assert.equal(composeScreen("h1\nh2\ns1\ns2\n", ["S1", "S2"]), "h1\nh2\nS1\nS2");
  assert.equal(composeScreen("h1\nh2\ns1\ns2\n", null), "h1\nh2\ns1\ns2\n", "no live lines: history as read");
  assert.equal(composeScreen("s1\n", ["S1", "S2", "S3"]), "S1\nS2\nS3", "live longer than history");
});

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
