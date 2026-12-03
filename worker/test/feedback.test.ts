import assert from "node:assert/strict";
import { test } from "node:test";
import { actionFeedback, PENDING_FEEDBACK } from "../src/dashboard/model.ts";

const ok = { type: "result", id: "k1", ok: true, data: {} } as const;

test("Key press is acknowledged: pending text, then 已送出 ↑ that clears", () => {
  assert.equal(PENDING_FEEDBACK, "送出中…");
  assert.deepEqual(actionFeedback("key", "up", ok), { kind: "ok", text: "已送出 ↑" });
});

test("every key button label", () => {
  const labels: Record<string, string> = {
    "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9",
    up: "↑", down: "↓", tab: "Tab", enter: "Enter", esc: "Esc",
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
  const fb = actionFeedback("key", "1", { type: "result", id: "k2", ok: false, error: "target_not_allowed" });
  assert.deepEqual(fb, { kind: "error", text: "target_not_allowed" });
});

test("a failure with detail keeps the code first", () => {
  const fb = actionFeedback("send", undefined, { type: "result", id: "k3", ok: false, error: "hc_failed", detail: "timed out" });
  assert.deepEqual(fb, { kind: "error", text: "hc_failed: timed out" });
});
