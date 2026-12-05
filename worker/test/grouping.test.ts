// Runs with `node --test worker/test/grouping.test.ts` (excluded from the Workers vitest pool).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_OPTIONS, applyFrame, emptyModel, reconnectDelay, view } from "../src/dashboard/model.ts";
import { terminalLabel, type Terminal } from "../../shared/protocol.ts";

const byHost = { ...DEFAULT_OPTIONS, groupBy: "host" as const };

const term = (t: Partial<Terminal> & { address: string }): Terminal => ({
  agent: "claude-code",
  cwd: "/tmp",
  state: "live",
  status: "idle",
  turn: 0,
  ...t,
});

test("Sessions grouped by host and labelled by Herdr name: the two-host example", () => {
  const m = emptyModel();
  applyFrame(m, { type: "snapshot", host: "macbook", at: 1, terminals: [term({ address: "t4w", where: "w1" }), term({ address: "t2", agent: "zsh" })] });
  applyFrame(m, { type: "snapshot", host: "macmini", at: 1, terminals: [term({ address: "t1", where: "w2" })] });
  const v = view(m, byHost);
  assert.deepEqual(
    v.groups.map((g) => [g.key, g.rows.map((r) => r.address)]),
    [
      ["macbook", ["t4w"]],
      ["macmini", ["t1"]],
    ],
  );
});

test("Sessions grouped by host and labelled by Herdr name: label fallback table", () => {
  assert.equal(terminalLabel({ address: "t1", where: "newssite / #303 GeneApi", cwd: "/Users/x/git/pts/newssite" }), "newssite / #303 GeneApi");
  assert.equal(terminalLabel({ address: "t1", name: "csr-test", cwd: "/tmp/csr-test" }), "csr-test");
  assert.equal(terminalLabel({ address: "t1", cwd: "/Users/x/git/pts/newssite" }), "newssite");
  assert.equal(terminalLabel({ address: "t1", cwd: "" }), "t1");
});

test("Sessions needing input are pinned on top: a status frame moves a session into the group", () => {
  const m = emptyModel();
  applyFrame(m, { type: "agent", host: "macmini", online: true });
  applyFrame(m, { type: "snapshot", host: "macmini", at: 1, terminals: [term({ address: "t6", where: "pts news site / main", status: "done" })] });
  assert.equal(view(m).needsInput.length, 0);
  applyFrame(m, {
    type: "status",
    host: "macmini",
    at: 2,
    terminal: term({ address: "t6", where: "pts news site / main", status: "blocked", statusMsg: "approve Bash: git push" }),
  });
  const pinned = view(m).needsInput;
  assert.deepEqual(pinned, [
    {
      host: "macmini",
      address: "t6",
      label: "pts news site / main",
      status: "blocked",
      statusMsg: "approve Bash: git push",
      online: true,
      cwd: "/tmp",
      turn: 0,
      workspace: "pts news site",
    },
  ]);
});

test("Errors and offline state are visible: a host is offline until its agent frame, and goes offline independently", () => {
  const m = emptyModel();
  applyFrame(m, { type: "snapshot", host: "macbook", at: 1, terminals: [term({ address: "t4w" })] });
  applyFrame(m, { type: "snapshot", host: "macmini", at: 1, terminals: [term({ address: "t1" })] });
  assert.deepEqual(view(m, byHost).groups.map((g) => g.online), [false, false]);
  applyFrame(m, { type: "agent", host: "macbook", online: true });
  applyFrame(m, { type: "agent", host: "macmini", online: true });
  applyFrame(m, { type: "agent", host: "macbook", online: false });
  const v = view(m, byHost);
  assert.deepEqual(v.groups.map((g) => [g.key, g.online, g.rows.length]), [
    ["macbook", false, 1],
    ["macmini", true, 1],
  ]);
});

test("Socket reconnect from the page: retry delays 1, 2, 4, 8, 16 s then 30 s", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 10].map(reconnectDelay), [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
});

test("Tagged Codex session listed", () => {
  const m = emptyModel();
  applyFrame(m, {
    type: "snapshot",
    host: "macbook",
    at: 1,
    launchers: [
      { id: "claude", label: "Claude Code" },
      { id: "codex", label: "Codex" },
    ],
    defaultLauncher: "claude",
    terminals: [
      term({ address: "t70", agent: "", status: "", launcher: "codex", name: "refactor" }),
      term({ address: "t2", agent: "zsh" }),
    ],
  });
  const rows = view(m, byHost).groups.flatMap((g) => g.rows);
  assert.deepEqual(
    rows.map((r) => [r.address, r.label, r.status, r.launcherLabel]),
    [["t70", "refactor", "", "Codex"]],
  );
});

test("A tagged row whose launcher the snapshot does not list shows the id", () => {
  const m = emptyModel();
  applyFrame(m, { type: "snapshot", host: "macbook", at: 1, terminals: [term({ address: "t71", agent: "", launcher: "gemini" })] });
  assert.equal(view(m, byHost).groups[0]!.rows[0]!.launcherLabel, "gemini");
});

test("Claude rows carry no launcher label", () => {
  const m = emptyModel();
  applyFrame(m, { type: "snapshot", host: "macbook", at: 1, terminals: [term({ address: "t4w" })] });
  assert.equal(view(m, byHost).groups[0]!.rows[0]!.launcherLabel, undefined);
});
