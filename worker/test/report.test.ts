// Runs with `node --test worker/test/report.test.ts` (excluded from the Workers vitest pool).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_OPTIONS, afterCreate, applyFrame, emptyModel, findRow, view } from "../src/dashboard/model.ts";
import { HANDOFF_REMINDER, POSTING, addAnswered, canHandOff, handoffCanStart, handoffChoice, handoffFrame, handoffNeedsCwd, handoffPrefill, handoffReminder, decisionFrame, parseAnswered, postButton, postPending, postReportFrame, postResult, postingLabel, reportInbox, reportPanelNode, reportRowNode } from "../src/dashboard/report.ts";
import { LIMITS, type SessionReport, type Terminal } from "../../shared/protocol.ts";

const S = 1000;
const MIN = 60 * S;
const NOW = Date.UTC(2026, 11, 14, 12);

const term = (t: Partial<Terminal> & { address: string }): Terminal => ({ agent: "claude-code", cwd: "/tmp", state: "live", status: "done", turn: 0, ...t });

const report = (r: Partial<SessionReport> = {}): SessionReport => ({
  id: "41c4077e-0bfa-4794-b191-424c06fb41b1",
  at: NOW - 5 * MIN,
  issue: 12,
  summary: "p95 從 820 ms 降到 310 ms",
  commits: [],
  verification: [],
  blockers: [],
  decisions: [],
  post: "review",
  ...r,
});

/** A stand-in for `document` that records every element created and refuses HTML parsing. */
class FakeEl {
  className = "";
  children: (FakeEl | string)[] = [];
  attrs: Record<string, string> = {};
  href = "";
  target = "";
  rel = "";
  type = "";
  disabled = false;
  hidden = false;
  onclick: (() => void) | null = null;
  private own = "";
  readonly tagName: string;
  constructor(tagName: string) {
    this.tagName = tagName;
  }
  get textContent(): string {
    return this.own + this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join("");
  }
  set textContent(v: string) {
    this.own = v;
    this.children = [];
  }
  set innerHTML(_v: string) {
    throw new Error("innerHTML used");
  }
  append(...n: (FakeEl | string)[]) {
    this.children.push(...n);
  }
  setAttribute(k: string, v: string) {
    this.attrs[k] = v;
  }
  /** Every element below this one, depth first. */
  all(): FakeEl[] {
    return this.children.flatMap((c) => (typeof c === "string" ? [] : [c, ...c.all()]));
  }
}

function fakeDoc() {
  const created: string[] = [];
  const doc = {
    createElement(tag: string) {
      created.push(tag);
      return new FakeEl(tag);
    },
  };
  return { doc: doc as unknown as Document, created };
}

const asFake = (e: unknown) => e as FakeEl;

// ---------- Session report on rows and the panel ----------

test("Example: posting label", () => {
  const rows: [SessionReport["post"], string | undefined, string][] = [
    ["posted", "https://github.com/o/r/issues/12#issuecomment-1", "已貼"],
    ["review", undefined, "待確認"],
    ["review", "https://github.com/o/r/issues/12#issuecomment-2", "已貼"],
    ["none", undefined, "未貼"],
    ["posted", undefined, "已貼"],
    ["review", "", "已貼"],
  ];
  for (const [post, postedUrl, label] of rows) {
    const r = report({ post });
    if (postedUrl !== undefined) r.postedUrl = postedUrl;
    assert.equal(postingLabel(r), label, `${post} ${postedUrl ?? "—"}`);
  }
});

test("Review report on the row: 待確認, the summary and 5 分鐘前", () => {
  const m = emptyModel();
  applyFrame(m, { type: "snapshot", host: "macbook", at: 1, terminals: [term({ address: "t4w", report: report({ post: "review", summary: "p95 從 820 ms 降到 310 ms", at: NOW - 5 * MIN }) })] });
  const row = findRow(m, "macbook", "t4w")!;
  const { doc } = fakeDoc();
  const node = asFake(reportRowNode(doc, row, NOW));
  const texts = node.all().map((e) => e.textContent);
  assert.ok(texts.includes("待確認"), JSON.stringify(texts));
  assert.ok(texts.includes("p95 從 820 ms 降到 310 ms"), JSON.stringify(texts));
  assert.ok(texts.includes("5 分鐘前"), JSON.stringify(texts));
});

test("an invalid report shows 回報格式錯誤 with its age on the row and the panel", () => {
  const m = emptyModel();
  applyFrame(m, { type: "snapshot", host: "macbook", at: 1, terminals: [term({ address: "t4w", reportInvalid: NOW - 2 * MIN })] });
  const row = findRow(m, "macbook", "t4w")!;
  for (const node of [reportRowNode(fakeDoc().doc, row, NOW), reportPanelNode(fakeDoc().doc, row, NOW)]) {
    const texts = asFake(node).all().map((e) => e.textContent);
    assert.ok(texts.includes("回報格式錯誤"), JSON.stringify(texts));
    assert.ok(texts.includes("2 分鐘前"), JSON.stringify(texts));
  }
  assert.equal(reportRowNode(fakeDoc().doc, { host: "h", address: "a" } as never, NOW), null);
});

test("Markup in a report is text: the row and panel show the characters and create no image", () => {
  const evil = "<img src=x onerror=alert(1)>";
  const m = emptyModel();
  applyFrame(m, {
    type: "snapshot",
    host: "macbook",
    at: 1,
    terminals: [term({ address: "t4w", report: report({ summary: evil, blockers: [evil], commits: [{ sha: "abc1234", title: evil }], decisions: [{ question: evil, options: [evil] }] }) })],
  });
  const row = findRow(m, "macbook", "t4w")!;
  for (const build of [reportRowNode, reportPanelNode]) {
    const { doc, created } = fakeDoc();
    const node = asFake(build(doc, row, NOW));
    assert.ok(node.textContent.includes(evil), node.textContent);
    assert.ok(!created.includes("img"), created.join(","));
  }
});

test("the panel shows the whole report: #issue, summary, lists and the posted link", () => {
  const m = emptyModel();
  applyFrame(m, {
    type: "snapshot",
    host: "macbook",
    at: 1,
    terminals: [
      term({
        address: "t4w",
        report: report({
          post: "posted",
          postedUrl: "https://github.com/o/r/issues/12#issuecomment-1",
          commits: [{ sha: "a1b2c3d", title: "fix: cache" }],
          verification: [{ command: "npm test", result: "41 passed" }],
          blockers: ["需要 staging 帳號"],
          decisions: [{ question: "要不要加記住我？", options: ["要", "不要"] }],
        }),
      }),
    ],
  });
  const { doc } = fakeDoc();
  const node = asFake(reportPanelNode(doc, findRow(m, "macbook", "t4w")!, NOW));
  const text = node.textContent;
  for (const part of ["#12", "p95 從 820 ms 降到 310 ms", "a1b2c3d", "fix: cache", "npm test", "41 passed", "需要 staging 帳號", "要不要加記住我？", "要", "不要"]) {
    assert.ok(text.includes(part), `${part} in ${text}`);
  }
  const links = node.all().filter((e) => e.tagName === "a");
  assert.equal(links.length, 1);
  assert.equal(links[0]!.href, "https://github.com/o/r/issues/12#issuecomment-1");
  assert.equal(links[0]!.target, "_blank");
  assert.equal(links[0]!.rel, "noopener");
});

test("a posted URL that is not https:// is not a link; no issue shows no #", () => {
  const m = emptyModel();
  applyFrame(m, { type: "snapshot", host: "macbook", at: 1, terminals: [term({ address: "t4w", report: report({ issue: null, post: "posted", postedUrl: "javascript:alert(1)" }) })] });
  const node = asFake(reportPanelNode(fakeDoc().doc, findRow(m, "macbook", "t4w")!, NOW));
  assert.equal(node.all().filter((e) => e.tagName === "a").length, 0);
  assert.ok(!node.textContent.includes("#"), node.textContent);
});

test("a report changes no label, status, group, sort or filter result", () => {
  const terminals = [term({ address: "t3m", where: "2026-election / #37", status: "done" }), term({ address: "t48", where: "newssite / #303", status: "idle", turn: 31 })];
  const withReport = terminals.map((t) => ({ ...t, report: report({ summary: "newssite 2026-election t48 done blocked" }) }));
  for (const opts of [
    DEFAULT_OPTIONS,
    { ...DEFAULT_OPTIONS, groupBy: "status" as const, sortBy: "turn" as const },
    { ...DEFAULT_OPTIONS, query: "newssite" },
    { ...DEFAULT_OPTIONS, query: "blocked" },
  ]) {
    const shape = (ts: Terminal[]) => {
      const m = emptyModel();
      applyFrame(m, { type: "snapshot", host: "macbook", at: 1, terminals: ts });
      const v = view(m, opts);
      return JSON.stringify([v.needsInput.map((r) => r.address), v.groups.map((g) => [g.key, g.rows.map((r) => [r.address, r.label, r.status])])]);
    };
    assert.equal(shape(withReport), shape(terminals), JSON.stringify(opts));
  }
});

// ---------- Report inbox ----------

function inboxModel(terminals: Terminal[], host = "macmini") {
  const m = emptyModel();
  applyFrame(m, { type: "agent", host, online: true });
  applyFrame(m, { type: "snapshot", host, at: 1, terminals });
  return m;
}

test("Review report enters the inbox: macmini t6 with its label and summary", () => {
  const m = inboxModel([term({ address: "t6", where: "myAgent / 登入頁", report: report({ post: "review", summary: "登入頁完成" }) }), term({ address: "t7", where: "myAgent / x" })]);
  assert.deepEqual(
    reportInbox(m, new Set()).map((e) => [e.host, e.address, e.label, e.summary]),
    [["macmini", "t6", "myAgent / 登入頁", "登入頁完成"]],
  );
});

test("Posted report leaves the inbox: the next snapshot gives it a postedUrl and it has no decisions", () => {
  const m = inboxModel([term({ address: "t6", report: report({ post: "review" }) })]);
  assert.equal(reportInbox(m, new Set()).length, 1);
  applyFrame(m, { type: "snapshot", host: "macmini", at: 2, terminals: [term({ address: "t6", report: report({ post: "review", postedUrl: "https://github.com/o/r/issues/12#issuecomment-2" }) })] });
  assert.deepEqual(reportInbox(m, new Set()), []);
});

test("a report with decisions stays in the inbox until its id is answered; posted and none reports without decisions never enter", () => {
  const decided = report({ id: "r1", post: "posted", postedUrl: "https://github.com/o/r/issues/12#issuecomment-1", decisions: [{ question: "要不要加記住我？", options: ["要", "不要"] }] });
  const m = inboxModel([term({ address: "t6", report: decided }), term({ address: "t8", report: report({ id: "r2", post: "none" }) }), term({ address: "t9", report: report({ id: "r3", post: "posted", postedUrl: "https://x/1" }) })]);
  assert.deepEqual(reportInbox(m, new Set()).map((e) => e.address), ["t6"]);
  assert.deepEqual(reportInbox(m, new Set(["r1"])), []);
});

test("a status frame updates the inbox; invalid reports and unlisted shells are not in it", () => {
  const m = inboxModel([term({ address: "t6", reportInvalid: 1 }), term({ address: "t2", agent: "zsh", report: report() })]);
  assert.deepEqual(reportInbox(m, new Set()), []);
  applyFrame(m, { type: "status", host: "macmini", at: 2, terminal: term({ address: "t6", report: report() }) });
  assert.deepEqual(reportInbox(m, new Set()).map((e) => e.address), ["t6"]);
});

test("answered ids: parsed defensively, newest kept last, at most the latest 200", () => {
  assert.deepEqual(parseAnswered(null), []);
  assert.deepEqual(parseAnswered("not json"), []);
  assert.deepEqual(parseAnswered(JSON.stringify(["a", 3, "b"])), ["a", "b"]);
  assert.deepEqual(addAnswered(["a", "b"], "a"), ["b", "a"]);
  const many = Array.from({ length: 200 }, (_, i) => `id${i}`);
  const next = addAnswered(many, "new");
  assert.equal(next.length, 200);
  assert.equal(LIMITS.maxAnsweredReports, 200);
  assert.equal(next[0], "id1");
  assert.equal(next.at(-1), "new");
  assert.deepEqual(parseAnswered(JSON.stringify([...many, "x"])).length, 200);
});

// ---------- Answer a report decision ----------

test("Pick an option: the exact send frame", () => {
  assert.deepEqual(decisionFrame("macbook", "t4w", "要不要加記住我？", "要"), { type: "cmd", host: "macbook", action: "send", target: "t4w", text: "要不要加記住我？ → 要" });
});

test("a decision answer is cut to the send text limit", () => {
  const f = decisionFrame("macbook", "t4w", "問".repeat(LIMITS.maxTextChars), "要");
  assert.equal([...f.text].length, LIMITS.maxTextChars);
  assert.equal(f.text, "問".repeat(LIMITS.maxTextChars));
});

// ---------- Post a report from the dashboard ----------

test("「貼到 issue」 is offered only for a review report with an issue and no postedUrl", () => {
  assert.equal(postButton(report({ post: "review", issue: 12 })).shown, true);
  assert.equal(postButton(report({ post: "review", issue: null })).shown, false);
  assert.equal(postButton(report({ post: "review", postedUrl: "https://github.com/o/r/issues/12#issuecomment-2" })).shown, false);
  assert.equal(postButton(report({ post: "posted", url: "https://x" })).shown, false);
  assert.equal(postButton(report({ post: "none" })).shown, false);
});

test("Post a review report: the exact post-report frame, 貼出中… and a disabled button", () => {
  const r = report({ id: "41c4077e-0bfa-4794-b191-424c06fb41b1" });
  assert.deepEqual(postReportFrame("macbook", "t4w", r), { type: "cmd", host: "macbook", action: "post-report", target: "t4w", text: "41c4077e-0bfa-4794-b191-424c06fb41b1" });
  const pending = postPending();
  assert.equal(POSTING, "貼出中…");
  assert.deepEqual({ kind: pending.kind, text: pending.text }, { kind: "pending", text: "貼出中…" });
  assert.deepEqual(postButton(r, pending), { shown: true, disabled: true });
});

test("Report replaced before posting: report_changed is shown and the button is enabled again", () => {
  const r = report();
  const s = postResult({ type: "result", id: "1", ok: false, error: "report_changed" });
  assert.deepEqual({ kind: s.kind, text: s.text }, { kind: "error", text: "report_changed" });
  assert.deepEqual(postButton(r, s), { shown: true, disabled: false });
  const failed = postResult({ type: "result", id: "1", ok: false, error: "post_failed", detail: "gh: HTTP 404" });
  assert.equal(failed.text, "post_failed: gh: HTTP 404");
  const timedOut = postResult({ type: "result", id: "1", ok: false, error: "hc_failed", detail: "timed out" });
  assert.equal(postButton(r, timedOut).disabled, false);
});

test("a posted report shows the returned URL as a link (https only) and the button goes away", () => {
  const ok = postResult({ type: "result", id: "1", ok: true, data: { url: "https://github.com/o/r/issues/12#issuecomment-9" } });
  assert.equal(ok.kind, "ok");
  assert.equal(ok.url, "https://github.com/o/r/issues/12#issuecomment-9");
  assert.equal(postButton(report(), ok).shown, false);
  assert.equal(postResult({ type: "result", id: "1", ok: true, data: { url: "javascript:alert(1)" } }).url, undefined);
});

// ---------- Hand off a report's issue ----------

function handoffModel(rep: SessionReport, offline: string[] = []) {
  const m = emptyModel();
  for (const host of ["macbook", "macmini"]) applyFrame(m, { type: "agent", host, online: !offline.includes(host) });
  applyFrame(m, { type: "snapshot", host: "macbook", at: 1, terminals: [term({ address: "t4w", cwd: "/Users/x/git/myAgent/sub", dir: "/Users/x/git/myAgent", report: rep })] });
  applyFrame(m, { type: "snapshot", host: "macmini", at: 1, terminals: [] });
  return m;
}

test("Hand off to another host: macmini gets the exact create frame and t9a is selected", () => {
  const m = handoffModel(report({ issue: 12, post: "posted", postedUrl: "https://github.com/o/r/issues/12#issuecomment-1" }));
  const row = findRow(m, "macbook", "t4w")!;
  assert.equal(canHandOff(row.report!), true);
  assert.deepEqual(handoffChoice(m, row.host), { hosts: ["macbook", "macmini"], preselect: "macbook" });
  assert.equal(handoffNeedsCwd(row, "macbook"), false);
  assert.equal(handoffNeedsCwd(row, "macmini"), true);
  const cwd = handoffPrefill(row);
  assert.equal(cwd, "/Users/x/git/myAgent");
  assert.equal(handoffCanStart(m, row, "macmini", cwd, true), true);
  assert.deepEqual(handoffFrame(row, "macmini", cwd, 12), { type: "cmd", host: "macmini", action: "create", cwd: "/Users/x/git/myAgent", text: "#12 接手", issue: 12 });
  assert.equal(afterCreate({ type: "result", id: "1", ok: true, data: { address: "t9a" } }).select, "t9a");
  assert.equal(handoffReminder(row.report!), false);
});

test("hand-off on the terminal's own host starts beside it; the 目錄 is trimmed and required elsewhere", () => {
  const m = handoffModel(report({ issue: 12 }));
  const row = findRow(m, "macbook", "t4w")!;
  assert.deepEqual(handoffFrame(row, "macbook", "", 12), { type: "cmd", host: "macbook", action: "create", target: "t4w", text: "#12 接手", issue: 12 });
  assert.deepEqual(handoffFrame(row, "macmini", "  /Users/y/myAgent ", 12), { type: "cmd", host: "macmini", action: "create", cwd: "/Users/y/myAgent", text: "#12 接手", issue: 12 });
  assert.equal(handoffFrame(row, "macmini", "   ", 12), null);
  assert.equal(handoffCanStart(m, row, "macmini", "   ", true), false);
  assert.equal(handoffCanStart(m, row, "macbook", "", true), true);
  assert.equal(handoffCanStart(m, row, "macbook", "", false), false);
});

test("an offline host is not offered and cannot start; an offline terminal host preselects the first online one", () => {
  const m = handoffModel(report({ issue: 12 }), ["macbook"]);
  const row = findRow(m, "macbook", "t4w")!;
  assert.deepEqual(handoffChoice(m, row.host), { hosts: ["macmini"], preselect: "macmini" });
  assert.equal(handoffCanStart(m, row, "macbook", "", true), false);
  assert.equal(handoffCanStart(m, row, "macmini", "/Users/x/git/myAgent", true), true);
});

test("Unposted report reminder: shown for review without postedUrl, and 開始 stays enabled", () => {
  const m = handoffModel(report({ issue: 12, post: "review" }));
  const row = findRow(m, "macbook", "t4w")!;
  assert.equal(handoffReminder(row.report!), true);
  assert.equal(HANDOFF_REMINDER, "這份回報還沒貼到 issue，下一手看不到。");
  assert.equal(handoffCanStart(m, row, "macbook", "", true), true);
  assert.equal(handoffReminder(report({ post: "none" })), false);
  assert.equal(handoffReminder(report({ post: "review", postedUrl: "https://github.com/o/r/issues/12#issuecomment-2" })), false);
});

test("No issue, no hand-off", () => {
  assert.equal(canHandOff(report({ issue: null })), false);
});

test("a report the agent posted without a URL (postedUrl \"\") counts as posted: 已貼, out of the inbox, no 貼到 issue", () => {
  const m = emptyModel();
  applyFrame(m, { type: "snapshot", host: "macbook", at: 1, terminals: [term({ address: "t4w", report: report({ post: "review", postedUrl: "" }) })] });
  const r = findRow(m, "macbook", "t4w")!.report!;
  assert.equal(r.postedUrl, "");
  assert.equal(postingLabel(r), "已貼");
  assert.equal(postButton(r).shown, false);
  assert.equal(handoffReminder(r), false);
  assert.deepEqual(reportInbox(m, new Set()).length, 0);
});
