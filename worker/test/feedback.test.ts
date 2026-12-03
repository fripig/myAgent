import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { actionFeedback, PENDING_FEEDBACK } from "../src/dashboard/model.ts";

const ok = { type: "result", id: "k1", ok: true, data: {} } as const;

test("Key press is acknowledged: pending text, then 已送出 ↑ that clears", () => {
  assert.equal(PENDING_FEEDBACK, "送出中…");
  assert.deepEqual(actionFeedback("key", "up", ok), { kind: "ok", text: "已送出 ↑" });
});

test("every key button label", () => {
  const labels: Record<string, string> = {
    up: "↑", down: "↓", tab: "Tab", enter: "Enter", esc: "Esc", end: "End",
  };
  for (const [key, label] of Object.entries(labels)) {
    assert.deepEqual(actionFeedback("key", key, ok), { kind: "ok", text: `已送出 ${label}` }, key);
  }
});

test("Prompt send is acknowledged; interrupt too", () => {
  assert.deepEqual(actionFeedback("send", undefined, ok), { kind: "ok", text: "已送出 prompt" });
  assert.deepEqual(actionFeedback("interrupt", undefined, ok), { kind: "ok", text: "已送出 中斷" });
});

test("Failed key press shows the error code and no 已送出 line", () => {
  const fb = actionFeedback("key", "enter", { type: "result", id: "k2", ok: false, error: "target_not_allowed" });
  assert.deepEqual(fb, { kind: "error", text: "target_not_allowed" });
});

test("a failure with detail keeps the code first", () => {
  const fb = actionFeedback("send", undefined, { type: "result", id: "k3", ok: false, error: "hc_failed", detail: "timed out" });
  assert.deepEqual(fb, { kind: "error", text: "hc_failed: timed out" });
});

test("End key press is acknowledged", () => {
  assert.deepEqual(actionFeedback("key", "end", ok), { kind: "ok", text: "已送出 End" });
});

test("Key buttons offered: exactly up, down, tab, enter, esc, end", () => {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const keys = [...html.matchAll(/data-key="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(keys, ["up", "down", "tab", "enter", "esc", "end"]);
});
