// Runs with `node --test worker/test/session-name.test.ts` (excluded from the Workers vitest pool).
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyFrame, emptyModel, findRow, panelMetaLine, rowSubLine, type Row } from "../src/dashboard/model.ts";
import type { Terminal } from "../../shared/protocol.ts";

const term = (t: Partial<Terminal> & { address: string }): Terminal => ({
  agent: "claude-code",
  cwd: "/Users/x/git/reports",
  state: "live",
  status: "done",
  turn: 3,
  ...t,
});

function rowOf(host: string, t: Terminal): Row {
  const m = emptyModel();
  applyFrame(m, { type: "snapshot", host, at: 1, terminals: [t] });
  return findRow(m, host, t.address)!;
}

test("Row shows the session name after the host", () => {
  const r = rowOf("macbook2", term({ address: "t3", where: "reports / 1", sessionName: "daily-issue-report-history" }));
  assert.equal(r.label, "reports / 1", "the label stays the Herdr name");
  assert.equal(r.sessionName, "daily-issue-report-history");
  assert.equal(rowSubLine(r, true), "macbook2 · daily-issue-report-history · t3");
  assert.equal(rowSubLine(r, false), "daily-issue-report-history · t3", "first when the host is not shown");
});

test("Row session name sits before the launcher label and the status message", () => {
  const r: Row = { ...rowOf("macbook", term({ address: "t9", where: "w / 1", sessionName: "N", statusMsg: "approve Bash: ls" })), launcherLabel: "Claude Code（公司）" };
  assert.equal(rowSubLine(r, true), "macbook · N · Claude Code（公司） · approve Bash: ls");
});

test("Name already in the label is not repeated", () => {
  const r = rowOf("macbook", term({ address: "t75", where: "newssite / #319 前台舊版型", sessionName: "#319 前台舊版型" }));
  assert.equal(rowSubLine(r, true), "macbook · t75");
  assert.equal(panelMetaLine("macbook", "t75", r), "macbook · t75 · done");
});

test("Panel shows the session name", () => {
  const r = rowOf("macbook2", term({ address: "t3", where: "reports / 1", sessionName: "daily-issue-report-history" }));
  assert.equal(panelMetaLine("macbook2", "t3", r), "macbook2 · daily-issue-report-history · t3 · done");
});

test("Older agent without a session name: row and panel lines are unchanged", () => {
  const r = rowOf("macmini", term({ address: "t1", where: "openab / 1" }));
  assert.ok(!("sessionName" in r));
  assert.equal(rowSubLine(r, true), "macmini · t1");
  assert.equal(rowSubLine(r, false), "t1");
  assert.equal(panelMetaLine("macmini", "t1", r), "macmini · t1 · done");
  assert.equal(panelMetaLine("macmini", "t1", undefined), "macmini · t1 · 已結束", "a session no longer listed");
  const blank = rowOf("macmini", term({ address: "t2", where: "x / 1", sessionName: "" }));
  assert.ok(!("sessionName" in blank), "an empty name is ignored");
});
