import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseLaunchers, launcherInfo } from "../src/launchers.ts";

const claude = { id: "claude", label: "Claude Code", argv: ["claude"] };
const codex = { id: "codex", label: "Codex", argv: ["codex"] };

test("no launchers configured: only the built-in claude, default claude", () => {
  const set = parseLaunchers({});
  assert.deepEqual(set.launchers, [{ ...claude, claude: true }]);
  assert.equal(set.defaultLauncher, "claude");
});

test("two launchers with defaultLauncher codex", () => {
  const set = parseLaunchers({ launchers: [claude, codex], defaultLauncher: "codex" });
  assert.deepEqual(
    set.launchers.map((l) => [l.id, l.claude]),
    [
      ["claude", true],
      ["codex", false],
    ],
  );
  assert.equal(set.defaultLauncher, "codex");
});

test("one launcher without defaultLauncher: default is the first", () => {
  assert.equal(parseLaunchers({ launchers: [codex] }).defaultLauncher, "codex");
});

test("defaultLauncher without launchers refers to the built-in list", () => {
  assert.equal(parseLaunchers({ defaultLauncher: "claude" }).defaultLauncher, "claude");
  assert.throws(() => parseLaunchers({ defaultLauncher: "codex" }), /defaultLauncher/);
});

test("a Claude launcher is argv[0] claude or a path ending in /claude", () => {
  const set = parseLaunchers({
    launchers: [
      { id: "a", label: "A", argv: ["claude", "--model", "opus"] },
      { id: "b", label: "B", argv: ["/Users/x/.local/bin/claude"] },
      { id: "c", label: "C", argv: ["claudex"] },
      { id: "d", label: "D", argv: ["/opt/claude-wrapper"] },
    ],
  });
  assert.deepEqual(
    set.launchers.map((l) => l.claude),
    [true, true, false, false],
  );
});

test("launcherInfo exposes id and label only, never argv", () => {
  const info = launcherInfo(parseLaunchers({ launchers: [claude, codex] }));
  assert.deepEqual(info, [
    { id: "claude", label: "Claude Code" },
    { id: "codex", label: "Codex" },
  ]);
});

const bad: [string, unknown, RegExp][] = [
  ["defaultLauncher not in launchers", { launchers: [codex], defaultLauncher: "claude" }, /defaultLauncher/],
  ["empty list", { launchers: [] }, /launchers must hold 1 to 8 entries/],
  ["nine entries", { launchers: Array.from({ length: 9 }, (_, i) => ({ id: `a${i}`, label: "A", argv: ["x"] })) }, /launchers must hold 1 to 8 entries/],
  ["not an array", { launchers: "codex" }, /launchers must hold 1 to 8 entries/],
  ["duplicate id", { launchers: [codex, codex] }, /launchers\[1\]\.id/],
  ["empty argv", { launchers: [{ id: "codex", label: "Codex", argv: [] }] }, /launchers\[0\]\.argv/],
  ["invalid id", { launchers: [{ id: "Codex!", label: "Codex", argv: ["codex"] }] }, /launchers\[0\]\.id must match/],
  ["id too long", { launchers: [{ id: "a".repeat(33), label: "A", argv: ["x"] }] }, /launchers\[0\]\.id/],
  ["empty label", { launchers: [{ id: "codex", label: "", argv: ["codex"] }] }, /launchers\[0\]\.label/],
  ["label too long", { launchers: [{ id: "codex", label: "a".repeat(33), argv: ["codex"] }] }, /launchers\[0\]\.label/],
  ["control char in label", { launchers: [{ id: "codex", label: "Co\tdex", argv: ["codex"] }] }, /launchers\[0\]\.label/],
  ["17 argv elements", { launchers: [{ id: "codex", label: "Codex", argv: Array(17).fill("x") }] }, /launchers\[0\]\.argv/],
  ["empty argv element", { launchers: [{ id: "codex", label: "Codex", argv: ["codex", ""] }] }, /launchers\[0\]\.argv/],
  ["NUL in argv", { launchers: [{ id: "codex", label: "Codex", argv: ["co\0dex"] }] }, /launchers\[0\]\.argv/],
  ["non-string argv", { launchers: [{ id: "codex", label: "Codex", argv: ["codex", 1] }] }, /launchers\[0\]\.argv/],
  ["entry not an object", { launchers: ["codex"] }, /launchers\[0\]/],
  ["defaultLauncher not a string", { launchers: [codex], defaultLauncher: 1 }, /defaultLauncher/],
];
for (const [name, cfg, msg] of bad) {
  test(`config refused: ${name}`, () => {
    assert.throws(() => parseLaunchers(cfg as Parameters<typeof parseLaunchers>[0]), msg);
  });
}

test("Invalid id stops the agent: main.ts exits before connecting and names the field", () => {
  const dir = mkdtempSync(join(tmpdir(), "csr-launchers-"));
  const cfg = join(dir, "agent.json");
  // A hub nobody listens on: reaching it would log a connection attempt, which must not happen.
  writeFileSync(cfg, JSON.stringify({ hubUrl: "ws://127.0.0.1:9/agent", token: "x".repeat(32), launchers: [{ id: "Codex!", label: "Codex", argv: ["codex"] }] }));
  chmodSync(cfg, 0o600);
  const r = spawnSync(process.execPath, [fileURLToPath(new URL("../src/main.ts", import.meta.url)), cfg], { encoding: "utf8", timeout: 10_000 });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /launchers\[0\]\.id must match/);
  assert.doesNotMatch(r.stdout + r.stderr, /connect/i);
});

// ---------- configDir (Claude account folder per launcher) ----------

const HOME = "/Users/x";
const dirs = new Set(["/Users/x/.claude-work", "/Users/x/acct2"]);
const isDir = (p: string) => dirs.has(p);
const withDir = (launcher: object, configDir: unknown) => parseLaunchers({ launchers: [{ ...launcher, configDir }] }, HOME, isDir);
const throwsAt = (fn: () => unknown) => assert.throws(fn, /launchers\[0\]\.configDir/);

test("Example: configDir checks", () => {
  assert.equal("configDir" in parseLaunchers({ launchers: [claude] }, HOME, isDir).launchers[0]!, false, "absent: no configDir");
  assert.equal(withDir(claude, "~/.claude-work").launchers[0]!.configDir, "/Users/x/.claude-work");
  assert.equal(withDir({ id: "claude", label: "C", argv: ["/opt/bin/claude", "--model", "opus"] }, "/Users/x/acct2").launchers[0]!.configDir, "/Users/x/acct2");
  throwsAt(() => withDir(claude, ".claude-work"));
  throwsAt(() => withDir(claude, "~/.claude-nope"));
  throwsAt(() => withDir(codex, "~/.claude-work"));
  throwsAt(() => withDir(claude, ""));
});

test("configDir: not a string, NUL, or over 1024 characters is refused", () => {
  throwsAt(() => withDir(claude, ["~/.claude-work"]));
  throwsAt(() => withDir(claude, "/Users/x/.claude-work\0"));
  throwsAt(() => withDir(claude, `/${"a".repeat(1024)}`));
});

test("Missing folder stops the agent: the message names the field", () => {
  assert.throws(() => withDir(claude, "~/.claude-nope"), (e: unknown) => e instanceof Error && e.message.includes("launchers[0].configDir"));
});

test("configDir never reaches the page", () => {
  assert.deepEqual(launcherInfo(withDir(claude, "~/.claude-work")), [{ id: "claude", label: "Claude Code" }]);
});

// ---------- Report skill notice for account folders ----------

import { reportSkillFolder, reportSkillWarnings } from "../src/launchers.ts";

test("report skill folder: configDir, else ~/.claude; tagged launchers have none", () => {
  const set = parseLaunchers({ launchers: [claude, { ...claude, id: "claude-work", configDir: "~/.claude-work" }, codex] }, HOME, isDir);
  assert.deepEqual(set.launchers.map((l) => reportSkillFolder(l, HOME)), ["/Users/x/.claude", "/Users/x/.claude-work", undefined]);
});

test("Account folder without the skill: one start log line naming the launcher, the folder and the ln -s command", () => {
  const set = parseLaunchers({ launchers: [claude, { ...claude, id: "claude-work", configDir: "~/.claude-work" }] }, HOME, isDir);
  const has = (folder: string) => folder === "/Users/x/.claude";
  const lines = reportSkillWarnings(set, HOME, "/Users/x/git/myAgent", has);
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /claude-work/);
  assert.ok(lines[0]!.includes("mkdir -p /Users/x/.claude-work/skills && ln -s /Users/x/git/myAgent/skills/csr-report /Users/x/.claude-work/skills/csr-report"), lines[0]);
  assert.deepEqual(reportSkillWarnings(set, HOME, "/r", () => true), []);
});

test("launcherInfo marks launchers whose folder lacks the skill with reportSkill false, and nothing else", () => {
  const set = parseLaunchers({ launchers: [claude, { ...claude, id: "claude-work", label: "Claude Code（公司）", configDir: "~/.claude-work" }, codex] }, HOME, isDir);
  assert.deepEqual(launcherInfo(set, (l) => l.id !== "claude-work"), [
    { id: "claude", label: "Claude Code" },
    { id: "claude-work", label: "Claude Code（公司）", reportSkill: false },
    { id: "codex", label: "Codex" },
  ]);
});
