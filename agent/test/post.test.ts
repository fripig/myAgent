import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, chmod, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CmdFrame, SessionReport } from "../../shared/protocol.ts";
import type { Hc } from "../src/hc.ts";
import { handleCmd } from "../src/allowlist.ts";
import { createTool, type ProcessRunner, type ToolOutput } from "../src/issues.ts";
import type { RecapReader, TranscriptFacts } from "../src/recap.ts";
import { createPostedStore, type PostedStore } from "../src/post.ts";

const SHELL = ["/bin/zsh", "-lc", 'exec "$@"', "csr"];
const ID = "41c4077e-0bfa-4794-b191-424c06fb41b1";
const ROOT = "/Users/x/git/myAgent";
const URL = "https://github.com/fripig/myAgent/issues/12#issuecomment-1";

const REPORT: SessionReport = {
  id: ID,
  at: 1797246177626,
  issue: 12,
  summary: "完成",
  commits: [],
  verification: [],
  blockers: [],
  decisions: [],
  post: "review",
};

const hc = {
  ls: async () => [
    { address: "t4w", agent: "claude-code", state: "live" },
    { address: "t2", agent: "zsh", state: "live" },
  ],
  lsTagged: async () => [],
  get: async (t: string) => ({ address: t, cwd: ROOT, foreground: { pid: 100, argv: ["claude"], cwd: ROOT } }),
} as unknown as Hc;

function reader(facts: () => TranscriptFacts): RecapReader & { calls: number[] } {
  const calls: number[] = [];
  return {
    calls,
    read: async () => undefined,
    readAll: async (pid) => (calls.push(pid), facts()),
    hasSession: async () => true,
  };
}

/** A git/gh/glab runner: origin on `remote`, and `post` answering the comment call. */
function tools(remote: string, post: Partial<ToolOutput> = { stdout: URL + "\n" }, gate?: Promise<void>) {
  const calls: { args: string[]; cwd: string }[] = [];
  const run: ProcessRunner = async (argv, cwd) => {
    const args = argv.slice(SHELL.length);
    calls.push({ args, cwd });
    let r: Partial<ToolOutput> = {};
    if (args[0] === "git" && args[1] === "rev-parse") r = { stdout: ROOT + "\n" };
    else if (args[0] === "git" && args[1] === "remote") r = { stdout: remote + "\n" };
    else {
      if (gate) await gate;
      r = post;
    }
    return { stdout: "", stderr: "", code: 0, timedOut: false, overflow: false, ...r };
  };
  return { tool: createTool(run), calls, posts: () => calls.filter((c) => c.args[0] !== "git") };
}

async function store(): Promise<{ store: PostedStore; path: string }> {
  const dir = await mkdtemp(join(tmpdir(), "posted-"));
  const path = join(dir, "claude-session-remote", "posted-reports.json");
  return { store: createPostedStore(path), path };
}

const cmd = (text: string, target = "t4w"): CmdFrame => ({ type: "cmd", id: "p1", host: "macbook", action: "post-report", target, text, origin: "o1" });

// ---------- Scenario: Post a review report on GitHub ----------

test("Post a session report to its issue: a review report is posted on GitHub with the marker, recorded, and reported with its URL", async () => {
  const t = tools("https://github.com/fripig/myAgent.git");
  const { store: posted, path } = await store();
  const r = reader(() => ({ report: { report: REPORT } }));
  const res = await handleCmd(cmd(ID), hc, undefined, { tool: t.tool }, undefined, undefined, { reader: r, posted });
  assert.deepEqual(res, { type: "result", id: "p1", ok: true, data: { url: URL }, origin: "o1" });
  const post = t.posts();
  assert.equal(post.length, 1);
  assert.deepEqual(post[0]!.args.slice(0, 4), ["gh", "issue", "comment", "12"]);
  assert.equal(post[0]!.args[4], "--body");
  assert.ok(post[0]!.args[5]!.startsWith(`<!-- csr-report ${ID} -->\n### 工作回報`));
  assert.equal(post[0]!.args.length, 6);
  assert.equal(post[0]!.cwd, ROOT);
  assert.deepEqual(r.calls, [100]);
  assert.equal(posted.get(ID), URL);
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), [{ id: ID, url: URL }]);
});

test("on GitLab the comment is a glab issue note", async () => {
  const t = tools("git@gitlab.example.com:team/app.git", { stdout: "https://gitlab.example.com/team/app/-/issues/12#note_9\n" });
  const { store: posted } = await store();
  const res = await handleCmd(cmd(ID), hc, undefined, { tool: t.tool }, undefined, undefined, { reader: reader(() => ({ report: { report: REPORT } })), posted });
  assert.equal(res?.ok, true);
  assert.deepEqual((res as { data: unknown }).data, { url: "https://gitlab.example.com/team/app/-/issues/12#note_9" });
  const post = t.posts()[0]!;
  assert.deepEqual(post.args.slice(0, 5), ["glab", "issue", "note", "12", "--message"]);
});

test("stdout without an https URL records an empty URL", async () => {
  const t = tools("https://github.com/o/r.git", { stdout: "done\n" });
  const { store: posted } = await store();
  const res = await handleCmd(cmd(ID), hc, undefined, { tool: t.tool }, undefined, undefined, { reader: reader(() => ({ report: { report: REPORT } })), posted });
  assert.deepEqual((res as { data: unknown }).data, { url: "" });
  assert.equal(posted.get(ID), "");
});

// ---------- Scenario: Stale press ----------

test("Post a session report to its issue: a stale or missing report is report_changed and runs no tool", async () => {
  const cases: TranscriptFacts[] = [{ report: { report: { ...REPORT, id: "00000000-0000-0000-0000-000000000000" } } }, {}, { report: { invalid: 5 } }];
  for (const facts of cases) {
    const t = tools("https://github.com/o/r.git");
    const { store: posted } = await store();
    const res = await handleCmd(cmd(ID), hc, undefined, { tool: t.tool }, undefined, undefined, { reader: reader(() => facts), posted });
    assert.equal(res?.ok, false);
    assert.equal((res as { error: string }).error, "report_changed", JSON.stringify(facts));
    assert.deepEqual(t.calls, []);
  }
});

test("a report without an issue is no_issue and runs no tool", async () => {
  const t = tools("https://github.com/o/r.git");
  const { store: posted } = await store();
  const res = await handleCmd(cmd(ID), hc, undefined, { tool: t.tool }, undefined, undefined, {
    reader: reader(() => ({ report: { report: { ...REPORT, issue: null, post: "none" } } })),
    posted,
  });
  assert.equal((res as { error: string }).error, "no_issue");
  assert.deepEqual(t.calls, []);
});

// ---------- Scenario: Second press posts nothing ----------

test("Post a session report to its issue: after a restart the recorded id is answered without posting", async () => {
  const { store: first, path } = await store();
  await first.record(ID, URL);
  const again = createPostedStore(path);
  const t = tools("https://github.com/o/r.git");
  const res = await handleCmd(cmd(ID), hc, undefined, { tool: t.tool }, undefined, undefined, { reader: reader(() => ({ report: { report: REPORT } })), posted: again });
  assert.deepEqual((res as { data: unknown }).data, { url: URL });
  assert.deepEqual(t.calls, []);
});

test("a report Claude already posted is answered with its URL without posting", async () => {
  const t = tools("https://github.com/o/r.git");
  const { store: posted } = await store();
  const mine = { ...REPORT, post: "posted" as const, url: URL, postedUrl: URL };
  const res = await handleCmd(cmd(ID), hc, undefined, { tool: t.tool }, undefined, undefined, { reader: reader(() => ({ report: { report: mine } })), posted });
  assert.deepEqual((res as { data: unknown }).data, { url: URL });
  assert.deepEqual(t.calls, []);
});

// ---------- Scenario: Post fails ----------

test("Post a session report to its issue: a failing glab is post_failed with its stderr and records nothing", async () => {
  const t = tools("git@gitlab.example.com:team/app.git", { code: 1, stderr: "\n401 Unauthorized\n" });
  const { store: posted } = await store();
  const res = await handleCmd(cmd(ID), hc, undefined, { tool: t.tool }, undefined, undefined, { reader: reader(() => ({ report: { report: REPORT } })), posted });
  assert.deepEqual(res, { type: "result", id: "p1", ok: false, error: "post_failed", detail: "401 Unauthorized", origin: "o1" });
  assert.equal(posted.get(ID), undefined);
});

test("a directory outside a repository is post_failed: not a git repository", async () => {
  const run: ProcessRunner = async () => ({ stdout: "", stderr: "fatal: not a git repository", code: 128, timedOut: false, overflow: false });
  const { store: posted } = await store();
  const res = await handleCmd(cmd(ID), hc, undefined, { tool: createTool(run) }, undefined, undefined, { reader: reader(() => ({ report: { report: REPORT } })), posted });
  assert.deepEqual([(res as { error: string }).error, (res as { detail: string }).detail], ["post_failed", "not a git repository"]);
});

test("a timed-out post is post_failed", async () => {
  const t = tools("https://github.com/o/r.git", { code: null, timedOut: true });
  const { store: posted } = await store();
  const res = await handleCmd(cmd(ID), hc, undefined, { tool: t.tool }, undefined, undefined, { reader: reader(() => ({ report: { report: REPORT } })), posted });
  assert.equal((res as { error: string }).error, "post_failed");
  assert.equal(posted.get(ID), undefined);
});

test("two presses for the same id run the tool once and both get its result", async () => {
  let open: () => void = () => {};
  const gate = new Promise<void>((r) => (open = r));
  const t = tools("https://github.com/o/r.git", { stdout: URL }, gate);
  const { store: posted } = await store();
  const deps = { reader: reader(() => ({ report: { report: REPORT } })), posted };
  const a = handleCmd(cmd(ID), hc, undefined, { tool: t.tool }, undefined, undefined, deps);
  const b = handleCmd({ ...cmd(ID), id: "p2" }, hc, undefined, { tool: t.tool }, undefined, undefined, deps);
  await new Promise((r) => setTimeout(r, 10));
  open();
  const [ra, rb] = await Promise.all([a, b]);
  assert.equal(t.posts().length, 1);
  assert.deepEqual((ra as { data: unknown }).data, { url: URL });
  assert.deepEqual(rb, { type: "result", id: "p2", ok: true, data: { url: URL }, origin: "o1" });
});

test("without report support post-report is action_not_allowed", async () => {
  const res = await handleCmd(cmd(ID), hc, undefined, { tool: tools("x").tool });
  assert.equal((res as { error: string }).error, "action_not_allowed");
});

// ---------- posted-reports file ----------

test("the store keeps the latest 500 ids", async () => {
  const { store: posted, path } = await store();
  for (let i = 0; i < 502; i++) await posted.record(`id-${i}`, `https://x/${i}`);
  const saved = JSON.parse(await readFile(path, "utf8")) as { id: string }[];
  assert.equal(saved.length, 500);
  assert.equal(saved[0]!.id, "id-2");
  assert.equal(posted.get("id-0"), undefined);
  assert.equal(posted.get("id-501"), "https://x/501");
});

test("an unreadable or malformed file starts empty; an unwritable one keeps ids in memory", async () => {
  const dir = await mkdtemp(join(tmpdir(), "posted-"));
  const bad = join(dir, "bad.json");
  await writeFile(bad, "{not json");
  assert.equal(createPostedStore(bad).get(ID), undefined);
  const ro = join(dir, "ro");
  await mkdir(ro);
  await chmod(ro, 0o500);
  const logs: string[] = [];
  const s = createPostedStore(join(ro, "posted.json"), (m) => logs.push(m));
  await s.record(ID, URL);
  assert.equal(s.get(ID), URL);
  assert.equal(logs.length, 1);
  await chmod(ro, 0o700);
});
