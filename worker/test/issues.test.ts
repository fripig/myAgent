// Runs with `node --test worker/test/issues.test.ts` (excluded from the Workers vitest pool).
import { test } from "node:test";
import assert from "node:assert/strict";
import { asIssuesData, groupIssues, issueCwdStep, issueHostChoice, issueStartOnShown, issueNeedsCwd, issueSessionName, issueStartParams, issuesHeader, mentionedIssues, safeColor, sessionsForIssue } from "../src/dashboard/issues.ts";
import { applyFrame, emptyModel } from "../src/dashboard/model.ts";
import type { IssueBoard, IssueItem, Terminal } from "../../shared/protocol.ts";

const board3: IssueBoard = { statuses: ["進行中", "討論中", "已完成"], colors: { "進行中": "#4ade80", "討論中": "#facc15" }, done: "已完成" };
const item = (id: number, status: string): IssueItem => ({ id, title: `t${id}`, url: "", updatedAt: "", status });

test("Example: grouping — board order, 無狀態 last, empty groups dropped, ascending id, done flagged", () => {
  const groups = groupIssues(board3, [item(15, "進行中"), item(12, "進行中"), item(20, "已完成"), item(7, "（無狀態）")]);
  assert.deepEqual(
    groups.map((g) => [g.status, g.issues.map((i) => i.id), g.done, g.color]),
    [
      ["進行中", [12, 15], false, "#4ade80"],
      ["已完成", [20], true, undefined],
      ["（無狀態）", [7], false, undefined],
    ],
  );
});

test("Example: grouping — no issues gives no groups", () => {
  assert.deepEqual(groupIssues(board3, []), []);
});

test("an issue whose status is not on the board is shown under 無狀態", () => {
  assert.deepEqual(groupIssues(board3, [item(3, "unknown")]).map((g) => g.status), ["（無狀態）"]);
});

test("safeColor keeps only #rgb and #rrggbb", () => {
  assert.equal(safeColor("#ff0000"), "#ff0000");
  assert.equal(safeColor("#0F0"), "#0F0");
  assert.equal(safeColor("red"), undefined);
  assert.equal(safeColor("#ff0000; background:url(x)"), undefined);
  assert.equal(safeColor(undefined), undefined);
});

test("mentionedIssues recognises the mod's mention forms", () => {
  assert.deepEqual(mentionedIssues("/a/myAgent/.claude/worktrees/gl-12-login"), [12]);
  assert.deepEqual(mentionedIssues("review issue #12"), [12]);
  assert.deepEqual(mentionedIssues("myAgent / 票 12"), [12]);
  assert.deepEqual(mentionedIssues("Work Item 8 and https://h/x/-/issues/9 and /work_items/10"), [8, 9, 10]);
  assert.deepEqual(mentionedIssues("#123 x"), [123]);
  assert.deepEqual(mentionedIssues("v1.2 and 42 apples and #123456"), []);
});

const term = (t: Partial<Terminal> & { address: string }): Terminal => ({ agent: "claude-code", cwd: "/tmp", state: "live", status: "idle", turn: 0, ...t });

test("Example: session matching", () => {
  const cases: [string, Partial<Terminal>, boolean][] = [
    ["macbook", { cwd: "/a/myAgent/.claude/worktrees/gl-12-login" }, true],
    ["macbook", { cwd: "/a/myAgent", name: "review issue #12" }, true],
    ["macbook", { cwd: "/a/myAgent", where: "myAgent / 票 12" }, true],
    ["macbook", { cwd: "/a/myAgent", name: "#123 x" }, false],
    ["macbook", { cwd: "/a/myAgentX", name: "#12" }, false],
    ["macmini", { cwd: "/a/myAgent", name: "#12" }, false],
  ];
  for (const [host, t, listed] of cases) {
    const m = emptyModel();
    applyFrame(m, { type: "snapshot", host, at: 1, terminals: [term({ address: "t5a", ...t })] });
    const found = sessionsForIssue(m, "macbook", "/a/myAgent", 12);
    assert.equal(found.length, listed ? 1 : 0, JSON.stringify([host, t]));
  }
});

test("Session mentions the issue: label and status come from the terminal; shells are ignored", () => {
  const m = emptyModel();
  applyFrame(m, {
    type: "snapshot",
    host: "macbook",
    at: 1,
    terminals: [
      term({ address: "t5a", cwd: "/Users/x/git/myAgent", name: "#12 新增登入頁", status: "working" }),
      term({ address: "t2", agent: "zsh", cwd: "/Users/x/git/myAgent", name: "#12" }),
    ],
  });
  assert.deepEqual(sessionsForIssue(m, "macbook", "/Users/x/git/myAgent", 12), [{ host: "macbook", address: "t5a", label: "#12 新增登入頁", status: "working" }]);
});

test("asIssuesData accepts the agent's shape and rejects anything else", () => {
  const good = { root: "/r", provider: "github", board: board3, issues: [item(1, "進行中")] };
  assert.deepEqual(asIssuesData(good), good);
  for (const bad of [null, "x", { ...good, issues: "no" }, { ...good, root: 5 }, { ...good, provider: "bitbucket" }, { ...good, board: { statuses: "x" } }, { ...good, issues: [{ id: "1" }] }]) {
    assert.equal(asIssuesData(bad), undefined, JSON.stringify(bad));
  }
});

test("issuesHeader names the provider and the root's last segment", () => {
  assert.equal(issuesHeader({ root: "/Users/x/git/myAgent", provider: "github" }), "GitHub · myAgent");
  assert.equal(issuesHeader({ root: "/srv/site/", provider: "gitlab" }), "GitLab · site");
});

test("Example: session name", () => {
  assert.equal(issueSessionName(12, "新增登入頁"), "#12 新增登入頁");
  const long = issueSessionName(7, "a".repeat(70));
  assert.equal(long, `#7 ${"a".repeat(60)}…`);
  assert.equal([...long].length, 64);
  assert.equal(issueSessionName(1, "b".repeat(61)), `#1 ${"b".repeat(61)}`);
});

test("a tagged session that mentions the issue is linked", () => {
  const m = emptyModel();
  applyFrame(m, {
    type: "snapshot",
    host: "macbook",
    at: 1,
    terminals: [term({ address: "t70", agent: "", launcher: "codex", cwd: "/Users/x/git/myAgent", name: "#12 codex 試做", status: "" })],
  });
  assert.deepEqual(
    sessionsForIssue(m, "macbook", "/Users/x/git/myAgent", 12).map((s) => s.address),
    ["t70"],
  );
});

// ---------- start on any online host ----------

function hostsModel(online: string[], offline: string[] = []) {
  const m = emptyModel();
  for (const host of online) applyFrame(m, { type: "agent", host, online: true });
  for (const host of offline) applyFrame(m, { type: "agent", host, online: false });
  return m;
}

const VIEW = { host: "macbook", target: "t4w" };

test("Start for an issue: one online host, no select, target of the view's session", () => {
  assert.deepEqual(issueHostChoice(hostsModel(["macbook"]), "macbook"), { hosts: ["macbook"], preselect: "macbook" });
  assert.deepEqual(issueStartParams(VIEW, "macbook", "", 12, "新增登入頁"), { target: "t4w", text: "#12 新增登入頁", issue: 12 });
});

test("Start for an issue on another host: cwd from the directory, no target", () => {
  assert.deepEqual(issueHostChoice(hostsModel(["macmini", "macbook"]), "macbook"), { hosts: ["macbook", "macmini"], preselect: "macbook" });
  assert.deepEqual(issueStartParams(VIEW, "macmini", "/Users/x/git/myAgent", 12, "新增登入頁"), { cwd: "/Users/x/git/myAgent", text: "#12 新增登入頁", issue: 12 });
});

test("Back to the view's host hides the directory: target again, directory ignored", () => {
  assert.equal(issueNeedsCwd(VIEW, "macmini"), true);
  assert.equal(issueNeedsCwd(VIEW, "macbook"), false);
  assert.deepEqual(issueStartParams(VIEW, "macbook", "/Users/x/git/myAgent", 12, "x"), { target: "t4w", text: "#12 x", issue: 12 });
});

test("issue start: directory trimmed; empty directory on another host gives nothing to send", () => {
  assert.deepEqual(issueStartParams(VIEW, "macmini", "  /Users/y/src ", 7, "a"), { cwd: "/Users/y/src", text: "#7 a", issue: 7 });
  assert.equal(issueStartParams(VIEW, "macmini", "  ", 7, "a"), null);
});

test("issue host select: the view's host offline preselects the first listed; none online offers none", () => {
  assert.deepEqual(issueHostChoice(hostsModel(["studio", "laptop"], ["macbook"]), "macbook"), { hosts: ["laptop", "studio"], preselect: "laptop" });
  assert.deepEqual(issueHostChoice(hostsModel([], ["macbook"]), "macbook"), { hosts: [], preselect: undefined });
});

// ---------- 目錄 prefill while the list loads ----------

test("issue 目錄: shown before the list arrives, it is filled with root once the list loads", () => {
  // Another host is picked while `issues` is still loading: shown, nothing to fill yet.
  let s = issueCwdStep({ shown: false, prefilled: false }, true, undefined, "");
  assert.deepEqual(s, { shown: true, prefilled: false, value: "" });
  // The list arrives: the empty field gets root.
  s = issueCwdStep(s, true, "/Users/x/git/myAgent", "");
  assert.deepEqual(s, { shown: true, prefilled: true, value: "/Users/x/git/myAgent" });
  // Later renders keep what the owner typed, even after clearing it.
  assert.deepEqual(issueCwdStep(s, true, "/Users/x/git/myAgent", ""), { shown: true, prefilled: true });
  assert.deepEqual(issueCwdStep(s, true, "/Users/x/git/myAgent", "/Users/y/src"), { shown: true, prefilled: true });
});

test("issue 目錄: typed before the list arrives, the owner's text is kept", () => {
  const s = issueCwdStep({ shown: true, prefilled: false }, true, "/Users/x/git/myAgent", "/Users/y/src");
  assert.deepEqual(s, { shown: true, prefilled: true });
});

test("issue 目錄: prefilled each time it becomes shown; hiding resets", () => {
  const shown = issueCwdStep({ shown: false, prefilled: false }, true, "/r", "old");
  assert.deepEqual(shown, { shown: true, prefilled: true, value: "/r" });
  const hidden = issueCwdStep(shown, false, "/r", "/edited");
  assert.deepEqual(hidden, { shown: false, prefilled: false });
  assert.deepEqual(issueCwdStep(hidden, true, "/r", "/edited"), { shown: true, prefilled: true, value: "/r" });
});

test("issue start row: the host select needs two online hosts; the 目錄 field shows whenever another host is chosen", () => {
  assert.deepEqual(issueStartOnShown(1, false), { row: false, hostSelect: false, cwd: false });
  assert.deepEqual(issueStartOnShown(2, false), { row: true, hostSelect: true, cwd: false });
  assert.deepEqual(issueStartOnShown(2, true), { row: true, hostSelect: true, cwd: true });
  // The view's host is offline and one other host is online: no select, but the directory is visible and editable.
  assert.deepEqual(issueStartOnShown(1, true), { row: true, hostSelect: false, cwd: true });
});
