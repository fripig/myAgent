import { test } from "node:test";
import assert from "node:assert/strict";
import { createTool, execProcessRunner, IssuesFailure, listIssues, loadBoard, TOOL_STEPS, type ProcessRunner, type ToolOutput } from "../src/issues.ts";

function fakeProcess(reply: Partial<ToolOutput> | ((argv: string[], cwd: string) => Partial<ToolOutput>) = {}) {
  const calls: { argv: string[]; cwd: string; timeoutMs: number; maxBytes: number }[] = [];
  const run: ProcessRunner = async (argv, cwd, timeoutMs, maxBytes) => {
    calls.push({ argv, cwd, timeoutMs, maxBytes });
    const r = typeof reply === "function" ? reply(argv, cwd) : reply;
    return { stdout: "", stderr: "", code: 0, timedOut: false, overflow: false, ...r };
  };
  return { run, calls };
}

const SHELL = ["/bin/zsh", "-lc", 'exec "$@"', "csr"];

// ---------- 2.1 tool runner ----------

test("tool runs each step through the fixed login shell with the design's exact argv, cwd, timeout and cap", async () => {
  const { run, calls } = fakeProcess();
  const tool = createTool(run);
  await tool(...TOOL_STEPS.root, "/a/dir");
  await tool(...TOOL_STEPS.remote, "/a/root");
  await tool(...TOOL_STEPS.github, "/a/root");
  await tool(...TOOL_STEPS.gitlab, "/a/root");
  assert.deepEqual(
    calls.map((c) => [c.argv, c.cwd, c.timeoutMs, c.maxBytes]),
    [
      [[...SHELL, "git", "rev-parse", "--show-toplevel"], "/a/dir", 12000, 1048576],
      [[...SHELL, "git", "remote", "get-url", "origin"], "/a/root", 12000, 1048576],
      [[...SHELL, "gh", "issue", "list", "--assignee", "@me", "--state", "open", "--limit", "100", "--json", "number,title,labels,url,updatedAt"], "/a/root", 12000, 1048576],
      [[...SHELL, "glab", "issue", "list", "--assignee=@me", "--per-page", "100", "--output", "json"], "/a/root", 12000, 1048576],
    ],
  );
});

test("tool refuses any program other than git, gh and glab without starting a process", async () => {
  const { run, calls } = fakeProcess();
  const tool = createTool(run);
  await assert.rejects(tool("rm" as never, ["-rf", "/"], "/a"));
  await assert.rejects(tool("/bin/sh" as never, ["-c", "id"], "/a"));
  assert.equal(calls.length, 0);
});

test("exec runner kills a process that runs past the timeout", async () => {
  const out = await execProcessRunner()(["/bin/sleep", "5"], "/", 200, 1024);
  assert.equal(out.timedOut, true);
});

test("exec runner stops a process whose stdout exceeds the cap", async () => {
  const out = await execProcessRunner()(["/usr/bin/yes"], "/", 5000, 1024);
  assert.equal(out.overflow, true);
  assert.notEqual(out.code, 0);
});

test("exec runner runs in the given cwd without HC_ variables", async () => {
  process.env.HC_TERMINAL = "t1";
  try {
    const pwd = await execProcessRunner()(["/bin/pwd"], "/tmp", 5000, 4096);
    assert.match(pwd.stdout.trim(), /\/tmp$/);
    const env = await execProcessRunner()(["/usr/bin/env"], "/", 5000, 1 << 20);
    assert.equal(env.code, 0);
    assert.doesNotMatch(env.stdout, /^HC_TERMINAL=/m);
  } finally {
    delete process.env.HC_TERMINAL;
  }
});

// ---------- 2.2 board from CLAUDE.md ----------

function files(map: Record<string, string>) {
  const reads: string[] = [];
  const read = async (path: string) => {
    reads.push(path);
    if (!(path in map)) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    return map[path]!;
  };
  return { read, reads };
}

const DEFAULT_STATUSES = ["進行中", "檢驗中", "測試站待檢驗", "正式站待檢驗", "已上線待檢驗", "可處理", "討論中", "已完成"];

test("Custom board: list items under ## Issue 狀態 until the next heading, own colour kept, palette by position", async () => {
  const { read } = files({ "/r/CLAUDE.md": "# P\n\n## Issue 狀態\n\n- 進行中 #ff0000\n- 討論中\n- 已完成\n\n## Other\n\n- not a status\n" });
  assert.deepEqual(await loadBoard("/r", read), {
    statuses: ["進行中", "討論中", "已完成"],
    colors: { "進行中": "#ff0000", "討論中": "#facc15" },
    done: "已完成",
  });
});

test("No board section: default eight statuses, done is 已完成, colours from the palette in order", async () => {
  const { read, reads } = files({ "/r/CLAUDE.md": "# P\n\n## Issue states\n- x\n" });
  const board = await loadBoard("/r", read);
  assert.deepEqual(reads, ["/r/CLAUDE.md", "/r/.claude/CLAUDE.md"]);
  assert.deepEqual(board.statuses, DEFAULT_STATUSES);
  assert.equal(board.done, "已完成");
  assert.deepEqual(board.colors, {
    "進行中": "#4ade80",
    "檢驗中": "#facc15",
    "測試站待檢驗": "#22d3ee",
    "正式站待檢驗": "#c084fc",
    "已上線待檢驗": "#60a5fa",
    "可處理": "#fb923c",
    "討論中": "#f472b6",
  });
});

test("palette cycles after seven non-done statuses", async () => {
  const items = ["a", "b", "c", "d", "e", "f", "g", "h", "done"].map((s) => `- ${s}`).join("\n");
  const { read } = files({ "/r/CLAUDE.md": `## Issue 狀態\n${items}\n` });
  assert.equal((await loadBoard("/r", read)).colors["h"], "#4ade80");
});

test("board falls back to .claude/CLAUDE.md; heading level and case are free; * and + items and #rgb accepted", async () => {
  const { read } = files({
    "/r/CLAUDE.md": "# nothing here\n",
    "/r/.claude/CLAUDE.md": "### ISSUE 狀態\n* 進行中 #0f0\n+ 已完成\n",
  });
  assert.deepEqual(await loadBoard("/r", read), { statuses: ["進行中", "已完成"], colors: { "進行中": "#0f0" }, done: "已完成" });
});

test("an Issue 狀態 heading with no list items before the next heading does not count", async () => {
  const { read } = files({ "/r/CLAUDE.md": "## Issue 狀態\n\ntext only\n## Next\n- a\n" });
  assert.deepEqual((await loadBoard("/r", read)).statuses, DEFAULT_STATUSES);
});

// ---------- 2.3 listIssues ----------

/** A fake tool answering by step; records every argv (without the shell prefix) and cwd. */
function fakeTool(script: { root?: Partial<ToolOutput>; remote?: Partial<ToolOutput>; list?: Partial<ToolOutput> }) {
  const calls: { args: string[]; cwd: string }[] = [];
  const { run } = fakeProcess((argv, cwd) => {
    const args = argv.slice(SHELL.length);
    calls.push({ args, cwd });
    if (args[0] === "git" && args[1] === "rev-parse") return script.root ?? {};
    if (args[0] === "git" && args[1] === "remote") return script.remote ?? {};
    return script.list ?? {};
  });
  return { tool: createTool(run), calls };
}

const noFiles = async (): Promise<string> => {
  throw new Error("ENOENT");
};

async function failure(p: Promise<unknown>): Promise<IssuesFailure> {
  try {
    await p;
  } catch (err) {
    assert.ok(err instanceof IssuesFailure, `expected IssuesFailure, got ${String(err)}`);
    return err;
  }
  assert.fail("expected a rejection");
}

test("GitHub issues listed", async () => {
  const root = "/Users/x/git/myAgent/.claude/worktrees/a";
  const { tool, calls } = fakeTool({
    root: { stdout: `${root}\n` },
    remote: { stdout: "https://github.com/fripig/myAgent.git\n" },
    list: {
      stdout: JSON.stringify([
        { number: 12, title: "新增登入頁", labels: [{ name: "bug" }, { name: "進行中" }], url: "https://github.com/fripig/myAgent/issues/12", updatedAt: "2026-12-01T00:00:00Z" },
      ]),
    },
  });
  const data = await listIssues(root, tool, noFiles);
  assert.deepEqual(data, {
    root,
    provider: "github",
    scope: "mine",
    board: data.board,
    issues: [
      { id: 12, title: "新增登入頁", url: "https://github.com/fripig/myAgent/issues/12", updatedAt: "2026-12-01T00:00:00Z", status: "進行中", labels: ["bug", "進行中"] },
    ],
  });
  assert.deepEqual(calls.at(-1)!.args, ["gh", ...TOOL_STEPS.github[1]]);
  assert.equal(data.board.done, "已完成");
  assert.deepEqual(calls.map((c) => [c.args[0], c.cwd]), [["git", root], ["git", root], ["gh", root]]);
});

test("GitLab issues listed", async () => {
  const { tool, calls } = fakeTool({
    root: { stdout: "/r\n" },
    remote: { stdout: "git@gitlab.example.com:team/site.git\n" },
    list: {
      stdout: JSON.stringify([
        { iid: 303, title: "匯出 CSV", labels: [], web_url: "https://gitlab.example.com/team/site/-/issues/303", updated_at: "2026-11-30T00:00:00Z" },
      ]),
    },
  });
  const data = await listIssues("/r/sub", tool, noFiles);
  assert.deepEqual(calls.at(-1)!.args, ["glab", "issue", "list", "--assignee=@me", "--per-page", "100", "--output", "json"]);
  assert.equal(data.provider, "gitlab");
  assert.deepEqual(data.issues, [
    { id: 303, title: "匯出 CSV", url: "https://gitlab.example.com/team/site/-/issues/303", updatedAt: "2026-11-30T00:00:00Z", status: "（無狀態）", labels: [] },
  ]);
});

test("All open issues listed", async () => {
  const gh = fakeTool({ root: { stdout: "/r\n" }, remote: { stdout: "https://github.com/a/b\n" }, list: { stdout: "[]" } });
  const data = await listIssues("/r", gh.tool, noFiles, "all");
  assert.equal(data.scope, "all");
  assert.deepEqual(gh.calls.at(-1)!.args, ["gh", "issue", "list", "--state", "open", "--limit", "100", "--json", "number,title,labels,url,updatedAt"]);
  const gl = fakeTool({ root: { stdout: "/r\n" }, remote: { stdout: "git@gitlab.example.com:t/s.git\n" }, list: { stdout: "[]" } });
  assert.equal((await listIssues("/r", gl.tool, noFiles, "all")).scope, "all");
  assert.deepEqual(gl.calls.at(-1)!.args, ["glab", "issue", "list", "--per-page", "100", "--output", "json"]);
});

test("remote lookup failure falls back to GitLab", async () => {
  const { tool, calls } = fakeTool({ root: { stdout: "/r\n" }, remote: { code: 2, stderr: "error: No such remote 'origin'" }, list: { stdout: "[]" } });
  const data = await listIssues("/r", tool, noFiles);
  assert.equal(data.provider, "gitlab");
  assert.equal(calls.at(-1)!.args[0], "glab");
});

test("board comes from the repository root's CLAUDE.md", async () => {
  const { tool } = fakeTool({ root: { stdout: "/r\n" }, remote: { stdout: "git@github.com:a/b.git\n" }, list: { stdout: "[]" } });
  const read = async (p: string) => {
    if (p === "/r/CLAUDE.md") return "## Issue 狀態\n- 做\n- 完\n";
    throw new Error("ENOENT");
  };
  const data = await listIssues("/r/deep/dir", tool, read);
  assert.deepEqual(data.board, { statuses: ["做", "完"], colors: { "做": "#4ade80" }, done: "完" });
});

test("Not a repository", async () => {
  const { tool, calls } = fakeTool({ root: { code: 128, stderr: "fatal: not a git repository (or any of the parent directories): .git" } });
  const err = await failure(listIssues("/tmp", tool, noFiles));
  assert.equal(err.detail, "not a git repository");
  assert.equal(calls.length, 1);
});

test("CLI not logged in", async () => {
  const { tool } = fakeTool({
    root: { stdout: "/r\n" },
    remote: { stdout: "https://github.com/a/b\n" },
    list: { code: 4, stderr: "To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable.\n" },
  });
  const err = await failure(listIssues("/r", tool, noFiles));
  assert.equal(err.detail, "To get started with GitHub CLI, please run:  gh auth login");
});

test("CLI hangs", async () => {
  const { tool } = fakeTool({ root: { stdout: "/r\n" }, remote: { stdout: "git@gitlab.com:a/b.git\n" }, list: { timedOut: true, code: null } });
  const err = await failure(listIssues("/r", tool, noFiles));
  assert.equal(err.detail, "glab timed out after 12000 ms");
});

test("list output over the cap, non-array JSON, broken JSON and silent failures are issues_failed", async () => {
  const cases: [Partial<ToolOutput>, string][] = [
    [{ overflow: true, code: null }, "gh output exceeded 1048576 bytes"],
    [{ stdout: '{"message":"x"}' }, "gh printed no issue list"],
    [{ stdout: "not json" }, "gh printed no issue list"],
    [{ code: 1, stderr: "" }, "gh exit 1"],
    [{ code: 1, stderr: "y".repeat(900) }, "y".repeat(500)],
  ];
  for (const [list, detail] of cases) {
    const { tool } = fakeTool({ root: { stdout: "/r\n" }, remote: { stdout: "https://github.com/a/b\n" }, list });
    const err = await failure(listIssues("/r", tool, noFiles));
    assert.equal(err.detail, detail);
  }
});

test("Example: issue field mapping", async () => {
  const board = async (p: string) => {
    if (p === "/r/CLAUDE.md") return "## Issue 狀態\n- 進行中\n- 討論中\n- 已完成\n";
    throw new Error("ENOENT");
  };
  const run = async (raw: unknown[]) => {
    const { tool } = fakeTool({ root: { stdout: "/r\n" }, remote: { stdout: "https://github.com/a/b\n" }, list: { stdout: JSON.stringify(raw) } });
    return (await listIssues("/r", tool, board)).issues;
  };
  const mapped = await run([
    { number: 1, title: "x", labels: [], url: "javascript:alert(1)", updatedAt: "" },
    { number: 2, title: "a\u001b[31mb", labels: [], url: "https://h/2", updatedAt: "" },
    { number: 3, title: "x", labels: [{ name: "討論中" }, { name: "進行中" }], url: "https://h/3", updatedAt: "" },
  ]);
  assert.equal(mapped[0]!.url, "");
  assert.equal(mapped[1]!.title, "a[31mb");
  assert.equal(mapped[2]!.status, "討論中");
  assert.deepEqual(mapped[2]!.labels, ["討論中", "進行中"]);
  const [cleaned, many] = await run([
    { number: 4, title: "x", labels: [{ name: "" }, { name: "a\u0007b" }, { name: "x".repeat(60) }], url: "", updatedAt: "" },
    { number: 5, title: "x", labels: Array.from({ length: 25 }, (_, i) => ({ name: `l${i}` })), url: "", updatedAt: "" },
  ]);
  assert.deepEqual(cleaned!.labels, ["ab", "x".repeat(50)]);
  assert.deepEqual(many!.labels, Array.from({ length: 20 }, (_, i) => `l${i}`));
  const capped = await run(Array.from({ length: 150 }, (_, i) => ({ number: i + 1, title: `t${i + 1}`, labels: [], url: `https://h/${i + 1}`, updatedAt: "" })));
  assert.equal(capped.length, 100);
  assert.equal(capped.at(-1)!.id, 100);
});

test("entries without a positive integer id are dropped; missing fields become empty strings", async () => {
  const { tool } = fakeTool({
    root: { stdout: "/r\n" },
    remote: { stdout: "https://github.com/a/b\n" },
    list: { stdout: JSON.stringify([{ number: "7" }, { number: -1 }, null, { number: 9 }]) },
  });
  const data = await listIssues("/r", tool, noFiles);
  assert.deepEqual(data.issues, [{ id: 9, title: "", url: "", updatedAt: "", status: "（無狀態）", labels: [] }]);
});
