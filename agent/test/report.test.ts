import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRecapReader } from "../src/recap.ts";
import { checkReport, reportComment } from "../src/report.ts";

const SID = "cb209ec7-2fc2-473d-ae29-86b1014ab0f0";
const UUID = "41c4077e-0bfa-4794-b191-424c06fb41b1";
const FENCE = "```";

function assistant(texts: string[], extra: Record<string, unknown> = {}): string {
  return (
    JSON.stringify({
      type: "assistant",
      isSidechain: false,
      uuid: UUID,
      timestamp: "2026-12-14T11:02:57.626Z",
      message: { role: "assistant", content: texts.map((text) => ({ type: "text", text })) },
      ...extra,
    }) + "\n"
  );
}
function block(json: string): string {
  return `做完了。\n\n${FENCE}csr-report\n${json}\n${FENCE}`;
}
const BASE = { issue: 12, summary: "完成", commits: [], verification: [], blockers: [], decisions: [], post: "review" };

async function home(transcript: string): Promise<string> {
  const h = await mkdtemp(join(tmpdir(), "report-"));
  await mkdir(join(h, ".claude", "sessions"), { recursive: true });
  const dir = join(h, ".claude", "projects", "-Users-x-git-myAgent");
  await mkdir(dir, { recursive: true });
  await writeFile(join(h, ".claude", "sessions", "68637.json"), JSON.stringify({ pid: 68637, sessionId: SID }));
  await writeFile(join(dir, `${SID}.jsonl`), transcript);
  return h;
}

// ---------- Scenario: Report found ----------

test("Session report in snapshots: report found", async () => {
  const h = await home(assistant(["先看一下"]) + assistant([block(JSON.stringify(BASE))]));
  const got = await createRecapReader(h).readAll(68637);
  assert.deepEqual(got.report, {
    report: {
      id: UUID,
      at: 1797246177626,
      issue: 12,
      summary: "完成",
      commits: [],
      verification: [],
      blockers: [],
      decisions: [],
      post: "review",
    },
  });
});

// ---------- Scenario: Broken block is flagged ----------

test("Session report in snapshots: broken block is flagged", async () => {
  const h = await home(assistant([block('{"issue":12,"summary":')]));
  const got = await createRecapReader(h).readAll(68637);
  assert.deepEqual(got.report, { invalid: 1797246177626 });
});

test("a fence that is never closed is flagged", async () => {
  const h = await home(assistant([`${FENCE}csr-report\n${JSON.stringify(BASE)}`]));
  assert.deepEqual((await createRecapReader(h).readAll(68637)).report, { invalid: 1797246177626 });
});

// ---------- Scenario: Later messages without a block keep the report ----------

test("Session report in snapshots: later messages without a block keep the report", async () => {
  const h = await home(assistant([block(JSON.stringify(BASE))]) + assistant(["好的"]) + assistant(["還有別的嗎？"]));
  const got = await createRecapReader(h).readAll(68637);
  assert.equal((got.report as { report: { id: string } }).report.id, UUID);
});

test("a report and a recap in the same transcript are both found", async () => {
  const recap = JSON.stringify({ type: "system", subtype: "away_summary", content: "摘要", timestamp: "2026-12-05T12:44:50.980Z" }) + "\n";
  const h = await home(assistant([block(JSON.stringify(BASE))]) + recap + assistant(["x"]));
  const got = await createRecapReader(h).readAll(68637);
  assert.deepEqual(got.recap, { recap: "摘要", recapAt: 1796474690980 });
  assert.equal((got.report as { report: { summary: string } }).report.summary, "完成");
});

test("the last report wins and the last fence of a message is used", async () => {
  const first = assistant([block(JSON.stringify({ ...BASE, summary: "第一份" }))]);
  const second = assistant([block(JSON.stringify({ ...BASE, summary: "舊" })), block(JSON.stringify({ ...BASE, summary: "第二份" }))]);
  const h = await home(first + second);
  assert.equal(((await createRecapReader(h).readAll(68637)).report as { report: { summary: string } }).report.summary, "第二份");
});

test("fences only in a tool call, a sidechain, or a non-assistant line are not reports", async () => {
  const toolOnly =
    JSON.stringify({
      type: "assistant",
      uuid: UUID,
      timestamp: "2026-12-14T11:02:57.626Z",
      message: { content: [{ type: "tool_use", input: { content: block(JSON.stringify(BASE)) } }] },
    }) + "\n";
  const side = assistant([block(JSON.stringify(BASE))], { isSidechain: true });
  const user = assistant([block(JSON.stringify(BASE))], { type: "user" });
  const badUuid = assistant([block(JSON.stringify(BASE))], { uuid: "../x" });
  const badTime = assistant([block(JSON.stringify(BASE))], { timestamp: "nope" });
  const h = await home(toolOnly + side + user + badUuid + badTime);
  assert.equal((await createRecapReader(h).readAll(68637)).report, undefined);
});

test("read() still returns only the recap", async () => {
  const h = await home(assistant([block(JSON.stringify(BASE))]));
  assert.equal(await createRecapReader(h).read(68637), undefined);
});

test("a report appended later is found on the next read", async () => {
  const h = await home(assistant(["開始"]));
  const reader = createRecapReader(h);
  assert.equal((await reader.readAll(68637)).report, undefined);
  await appendFile(join(h, ".claude", "projects", "-Users-x-git-myAgent", `${SID}.jsonl`), assistant([block(JSON.stringify(BASE))]));
  assert.equal(((await reader.readAll(68637)).report as { report: { id: string } }).report.id, UUID);
});

// ---------- Example: block checks ----------

test("Example: block checks", () => {
  const commit = (i: number) => ({ sha: `a1b2c3${(i % 10).toString()}`, title: `c${i}` });
  const rows: [string, unknown, "report" | "invalid", ((r: Record<string, unknown>) => void)?][] = [
    ["issue 12, all arrays present, post review", BASE, "report"],
    ["issue null, post none", { ...BASE, issue: null, post: "none" }, "report"],
    ['issue "12" (string)', { ...BASE, issue: "12" }, "invalid"],
    ["post posted without url", { ...BASE, post: "posted" }, "invalid"],
    ["decisions item with 1 option", { ...BASE, decisions: [{ question: "q", options: ["a"] }] }, "invalid"],
    [
      "30 commits",
      { ...BASE, commits: Array.from({ length: 30 }, (_, i) => commit(i)) },
      "report",
      (r) => assert.equal((r.commits as unknown[]).length, 20),
    ],
    ["sha zzz1234", { ...BASE, commits: [{ sha: "zzz1234", title: "x" }] }, "invalid"],
  ];
  for (const [name, value, want, more] of rows) {
    const got = checkReport(value, UUID, 1);
    assert.equal(got === undefined ? "invalid" : "report", want, name);
    if (got && more) more(got as unknown as Record<string, unknown>);
  }
});

test("bounds: long strings are cut with …, control characters removed, newlines kept only in summary", () => {
  const got = checkReport(
    {
      ...BASE,
      summary: "第一行\n第二行\u0007" + "字".repeat(700),
      blockers: ["卡\n住" + "x".repeat(300)],
      decisions: [{ question: "q", options: ["o".repeat(100), "b", "c", "d", "e"] }],
      post: "posted",
      url: "https://github.com/o/r/issues/12#issuecomment-1",
    },
    UUID,
    1,
  )!;
  assert.equal(Array.from(got.summary).length, 600);
  assert.ok(got.summary.startsWith("第一行\n第二行字"));
  assert.ok(got.summary.endsWith("…"));
  assert.equal(Array.from(got.blockers[0]!).length, 200);
  assert.ok(got.blockers[0]!.startsWith("卡住x"));
  assert.equal(got.decisions[0]!.options.length, 4);
  assert.equal(Array.from(got.decisions[0]!.options[0]!).length, 80);
  assert.equal(got.url, "https://github.com/o/r/issues/12#issuecomment-1");
  assert.equal(got.postedUrl, "https://github.com/o/r/issues/12#issuecomment-1");
});

test("type checks: wrong shapes are invalid", () => {
  const bad: unknown[] = [
    null,
    [],
    "x",
    { ...BASE, summary: "" },
    { ...BASE, summary: "\u0007" },
    { ...BASE, issue: 0 },
    { ...BASE, issue: 1_000_000 },
    { ...BASE, issue: 1.5 },
    { ...BASE, post: "maybe" },
    { ...BASE, commits: "a1b2c3d" },
    { ...BASE, verification: [{ command: "npm test" }] },
    { ...BASE, blockers: [1] },
    { ...BASE, decisions: [{ question: "q", options: "a" }] },
    { ...BASE, post: "posted", url: 5 },
    (({ blockers: _b, ...rest }) => rest)(BASE),
  ];
  for (const v of bad) assert.equal(checkReport(v, UUID, 1), undefined, JSON.stringify(v));
});

test("a posted url that is not https is dropped, so the report has no postedUrl", () => {
  const got = checkReport({ ...BASE, post: "posted", url: "javascript:alert(1)" }, UUID, 1)!;
  assert.equal(got.url, undefined);
  assert.equal(got.postedUrl, undefined);
});

// ---------- Issue comment format ----------

const FULL = {
  id: UUID,
  at: 1,
  issue: 12,
  summary: "新增登入頁",
  commits: [{ sha: "a1b2c3d", title: "新增登入頁" }],
  verification: [{ command: "npm test", result: "42 passed" }],
  blockers: ["等 OAuth 金鑰"],
  decisions: [{ question: "要不要加記住我？", options: ["要", "不要"] }],
  post: "review" as const,
};

test("Example: full comment body", () => {
  const want = [
    `<!-- csr-report ${UUID} -->`,
    "### 工作回報",
    "",
    "新增登入頁",
    "",
    "**Commits**",
    "- `a1b2c3d` 新增登入頁",
    "",
    "**驗證**",
    "- `npm test` — 42 passed",
    "",
    "**卡點**",
    "- 等 OAuth 金鑰",
    "",
    "**待決定**",
    "- 要不要加記住我？（選項：要／不要）",
  ].join("\n");
  assert.equal(reportComment(FULL), want);
});

test("Issue comment format: empty sections are left out", () => {
  const got = reportComment({ ...FULL, summary: "完成", verification: [], blockers: [], decisions: [] });
  assert.equal(got, [`<!-- csr-report ${UUID} -->`, "### 工作回報", "", "完成", "", "**Commits**", "- `a1b2c3d` 新增登入頁"].join("\n"));
});
