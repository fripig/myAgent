// Runs with `node --test worker/test/create.test.ts` (excluded from the Workers vitest pool).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_OPTIONS, afterClose, afterCreate, applyFrame, armStep, closeFeedback, createFeedback, createHostsFor, createParams, emptyModel, launcherChoices, siblingFor, view } from "../src/dashboard/model.ts";
import type { Terminal } from "../../shared/protocol.ts";

const term = (t: Partial<Terminal> & { address: string }): Terminal => ({ agent: "claude-code", cwd: "/tmp", state: "live", status: "idle", turn: 0, ...t });

function model(hosts: Record<string, Terminal[]>, offline: string[] = []) {
  const m = emptyModel();
  for (const [host, terminals] of Object.entries(hosts)) {
    applyFrame(m, { type: "agent", host, online: !offline.includes(host) });
    applyFrame(m, { type: "snapshot", host, at: 1, terminals });
  }
  return m;
}

const group = (v: ReturnType<typeof view>, key: string) => v.groups.find((g) => g.key === key)!;

test("Create in a one-host workspace: sibling is the first row in the group's order", () => {
  const m = model({ macbook: [term({ address: "t4c", where: "newssite / Claude Code" }), term({ address: "t48", where: "newssite / #303 GeneApi" })] });
  const g = group(view(m), "newssite");
  assert.deepEqual(createHostsFor(g), ["macbook"]);
  assert.equal(siblingFor(g, "macbook")?.address, "t48");
});

test("sibling follows the current sort", () => {
  const m = model({ macbook: [term({ address: "t4c", where: "newssite / Claude Code", turn: 95 }), term({ address: "t48", where: "newssite / #303 GeneApi", turn: 27 })] });
  const g = group(view(m, { ...DEFAULT_OPTIONS, sortBy: "turn" }), "newssite");
  assert.equal(siblingFor(g, "macbook")?.address, "t4c");
});

test("Workspace on two hosts", () => {
  const m = model({
    macmini: [term({ address: "t6", where: "pts news site / main" })],
    macbook: [term({ address: "t9", where: "pts news site / x" })],
  });
  const g = group(view(m), "pts news site");
  assert.deepEqual(createHostsFor(g), ["macbook", "macmini"]);
  assert.equal(siblingFor(g, "macmini")?.address, "t6");
  assert.equal(siblingFor(g, "macbook")?.address, "t9");
});

test("Offline host not offered", () => {
  const m = model({ macmini: [term({ address: "t1", where: "openab / 1" })], macbook: [term({ address: "t4w", where: "openab / 2" })] }, ["macmini"]);
  const g = group(view(m), "openab");
  assert.deepEqual(createHostsFor(g), ["macbook"]);
  assert.equal(siblingFor(g, "macmini"), undefined);
  const only = group(view(model({ macmini: [term({ address: "t1", where: "openab / 1" })] }, ["macmini"])), "openab");
  assert.deepEqual(createHostsFor(only), []);
});

test("create feedback: 已建立, or the error code", () => {
  assert.deepEqual(createFeedback({ type: "result", id: "1", ok: true, data: { address: "t5a" } }), { kind: "ok", text: "已建立" });
  assert.deepEqual(createFeedback({ type: "result", id: "1", ok: false, error: "session_limit" }), { kind: "error", text: "session_limit" });
});

test("close feedback: 已關閉 <label>, or the error code", () => {
  assert.deepEqual(closeFeedback({ type: "result", id: "1", ok: true, data: { closed: "t4c" } }, "newssite / Claude Code"), { kind: "ok", text: "已關閉 newssite / Claude Code" });
  assert.deepEqual(closeFeedback({ type: "result", id: "1", ok: false, error: "target_not_allowed" }, "x"), { kind: "error", text: "target_not_allowed" });
  assert.deepEqual(closeFeedback({ type: "result", id: "1", ok: false, error: "hc_failed", detail: "no such terminal" }, "x"), { kind: "error", text: "hc_failed: no such terminal" });
});

// ---------- close arming ----------

test("Two taps close a session: taps at 0 and 2999 ms fire once", () => {
  const a = armStep({ armedAt: null }, 0);
  assert.deepEqual(a, { fire: false, armedAt: 0 });
  const b = armStep({ armedAt: a.armedAt }, 2999);
  assert.deepEqual(b, { fire: true, armedAt: null });
});

test("Single tap does nothing: a tap after 3000 ms re-arms without firing", () => {
  const a = armStep({ armedAt: null }, 0);
  const b = armStep({ armedAt: a.armedAt }, 3001);
  assert.deepEqual(b, { fire: false, armedAt: 3001 });
  assert.deepEqual(armStep({ armedAt: 0 }, 3000), { fire: true, armedAt: null });
});

// ---------- after a result ----------

test("Refused create: session_limit keeps the form open and selects nothing", () => {
  assert.deepEqual(afterCreate({ type: "result", id: "1", ok: false, error: "session_limit" }), { closeForm: false });
});

test("create success closes the form and selects the new address", () => {
  assert.deepEqual(afterCreate({ type: "result", id: "1", ok: true, data: { address: "t5a" } }), { closeForm: true, select: "t5a" });
  assert.deepEqual(afterCreate({ type: "result", id: "1", ok: true, data: null }), { closeForm: true });
});

test("Close refused: target_not_allowed does not deselect", () => {
  assert.deepEqual(afterClose({ type: "result", id: "1", ok: false, error: "target_not_allowed" }), { deselect: false });
  assert.deepEqual(afterClose({ type: "result", id: "1", ok: true, data: { closed: "t4c" } }), { deselect: true });
});

// ---------- agent select ----------

const TWO = [
  { id: "claude", label: "Claude Code" },
  { id: "codex", label: "Codex" },
];

function withLaunchers(m: ReturnType<typeof model>, host: string, launchers: { id: string; label: string }[], defaultLauncher?: string) {
  const terminals = [...m.hosts.get(host)!.terminals.values()];
  applyFrame(m, { type: "snapshot", host, at: 2, terminals, launchers, defaultLauncher });
}

test("Choose Codex", () => {
  const m = model({ macbook: [term({ address: "t4c", where: "newssite / Claude Code" }), term({ address: "t48", where: "newssite / #303 GeneApi" })] });
  withLaunchers(m, "macbook", TWO, "claude");
  const choice = launcherChoices(m, "macbook");
  assert.deepEqual(choice, { options: TWO, selected: "claude" });
  const sibling = siblingFor(group(view(m), "newssite"), "macbook")!;
  assert.deepEqual(createParams(sibling.address, "", choice ? "codex" : undefined), { target: "t48", launcher: "codex" });
});

test("Host change rebuilds the agent select", () => {
  const m = model({
    macbook: [term({ address: "t9", where: "pts news site / x" })],
    macmini: [term({ address: "t6", where: "pts news site / main" })],
  });
  withLaunchers(m, "macbook", TWO, "codex");
  withLaunchers(m, "macmini", [{ id: "claude", label: "Claude Code" }], "claude");
  assert.deepEqual(launcherChoices(m, "macbook"), { options: TWO, selected: "codex" });
  // Switching to macmini: one option, so no select and no launcher in the command.
  assert.equal(launcherChoices(m, "macmini"), null);
  assert.deepEqual(createParams("t6", "x", undefined), { target: "t6", text: "x" });
});

test("agent select: a default missing from the list preselects the first; no snapshot options means no select", () => {
  const m = model({ macbook: [term({ address: "t9", where: "w / x" })] });
  assert.equal(launcherChoices(m, "macbook"), null);
  withLaunchers(m, "macbook", TWO, "gemini");
  assert.equal(launcherChoices(m, "macbook")?.selected, "claude");
  withLaunchers(m, "macbook", TWO);
  assert.equal(launcherChoices(m, "macbook")?.selected, "claude");
  assert.equal(launcherChoices(m, "nohost"), null);
});

test("Launcher refused", () => {
  const r = { type: "result" as const, id: "x", ok: false as const, error: "launcher_not_allowed" as const };
  assert.equal(afterCreate(r).closeForm, false);
  assert.equal(createFeedback(r).text, "launcher_not_allowed");
});
