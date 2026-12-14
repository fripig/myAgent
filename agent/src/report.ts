// Finds the latest `csr-report` block Claude wrote in a session transcript (session-report "Report
// block convention") and checks it. Like recaps, the transcript is not a documented interface:
// a line that does not look like an assistant message with a fence is simply not a report.

import { LIMITS, REPORT_POSTS, type ReportPost, type SessionReport } from "../../shared/protocol.ts";

/** What one transcript line says about the session report. */
export type ReportFound = { report: SessionReport } | { invalid: number };

export const REPORT_MARKER = Buffer.from("csr-report");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA = /^[0-9a-f]{7,40}$/;
const OPEN = "```csr-report";
const CLOSE = "```";
// C0 and C1 control characters, DEL included; the second keeps `\n`.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
const HAS_CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const CONTROL_BUT_NEWLINE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g;

/** `s` without control characters, trimmed, and cut to `max` characters, the last being `…` when cut. */
function bound(s: string, max: number, keepNewlines = false): string {
  const clean = s.replace(keepNewlines ? CONTROL_BUT_NEWLINE : CONTROL, "").trim();
  const chars = Array.from(clean);
  return chars.length > max ? chars.slice(0, max - 1).join("") + "…" : clean;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";

function list<T>(v: unknown, item: (x: unknown) => T | undefined, max: number): T[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: T[] = [];
  for (const x of v) {
    const t = item(x);
    if (t === undefined) return undefined;
    out.push(t);
  }
  return out.slice(0, max);
}

/** The block's fields checked against the report format and bounded; undefined when a type check fails. */
export function checkReport(v: unknown, id: string, at: number): SessionReport | undefined {
  if (!isObject(v)) return undefined;
  const issue = v.issue;
  if (issue !== null && !(typeof issue === "number" && Number.isInteger(issue) && issue >= 1 && issue <= LIMITS.maxIssueId)) return undefined;
  if (!isStr(v.summary)) return undefined;
  const summary = bound(v.summary, LIMITS.maxReportSummaryChars, true);
  if (summary === "") return undefined;
  const str = (x: unknown) => (isStr(x) ? bound(x, LIMITS.maxReportStringChars) : undefined);
  const commits = list(
    v.commits,
    (c) => (isObject(c) && isStr(c.sha) && SHA.test(c.sha) && isStr(c.title) ? { sha: c.sha, title: bound(c.title, LIMITS.maxReportStringChars) } : undefined),
    LIMITS.maxReportCommits,
  );
  const verification = list(
    v.verification,
    (c) => (isObject(c) && isStr(c.command) && isStr(c.result) ? { command: str(c.command)!, result: str(c.result)! } : undefined),
    LIMITS.maxReportVerification,
  );
  const blockers = list(v.blockers, str, LIMITS.maxReportBlockers);
  const decisions = list(
    v.decisions,
    (d) => {
      if (!isObject(d) || !isStr(d.question)) return undefined;
      const options = list(d.options, (o) => (isStr(o) ? bound(o, LIMITS.maxReportOptionChars) : undefined), LIMITS.maxReportOptions);
      if (!options || (d.options as unknown[]).length < LIMITS.minReportOptions) return undefined;
      return { question: str(d.question)!, options };
    },
    LIMITS.maxReportDecisions,
  );
  if (!commits || !verification || !blockers || !decisions) return undefined;
  if (!(REPORT_POSTS as readonly unknown[]).includes(v.post)) return undefined;
  const post = v.post as ReportPost;
  const report: SessionReport = { id, at, issue: issue as number | null, summary, commits, verification, blockers, decisions, post };
  if (post === "posted") {
    if (!isStr(v.url)) return undefined;
    // A cut URL would point somewhere else: an over-long or non-https URL is dropped, not cut.
    if (v.url.startsWith("https://") && v.url.length <= LIMITS.maxReportUrlChars && !HAS_CONTROL.test(v.url)) {
      report.url = v.url;
      report.postedUrl = v.url;
    }
  }
  return report;
}

/** The report a transcript line carries: undefined when the line is not an assistant message with a `csr-report` fence. */
export function parseReportLine(line: Buffer): ReportFound | undefined {
  if (line.indexOf(REPORT_MARKER) < 0) return undefined;
  let v: unknown;
  try {
    v = JSON.parse(line.toString("utf8"));
  } catch {
    return undefined;
  }
  if (!isObject(v) || v.type !== "assistant" || v.isSidechain === true) return undefined;
  if (!isStr(v.uuid) || !UUID.test(v.uuid) || !isStr(v.timestamp)) return undefined;
  const at = Date.parse(v.timestamp);
  if (!Number.isFinite(at)) return undefined;
  const content = isObject(v.message) ? v.message.content : undefined;
  if (!Array.isArray(content)) return undefined;
  const text = content
    .filter((c): c is { type: "text"; text: string } => isObject(c) && c.type === "text" && isStr(c.text))
    .map((c) => c.text)
    .join("\n");
  const lines = text.split("\n");
  const open = lines.lastIndexOf(OPEN);
  if (open < 0) return undefined;
  const close = lines.indexOf(CLOSE, open + 1);
  if (close < 0) return { invalid: at };
  let block: unknown;
  try {
    block = JSON.parse(lines.slice(open + 1, close).join("\n"));
  } catch {
    return { invalid: at };
  }
  const report = checkReport(block, v.uuid, at);
  return report ? { report } : { invalid: at };
}

/**
 * The issue comment for a report (session-report "Issue comment format"), with the marker line the
 * agent adds so a duplicate can be told apart by hand. Claude renders the same format from the skill.
 */
export function reportComment(r: SessionReport): string {
  const sections: string[][] = [[`<!-- csr-report ${r.id} -->`, "### 工作回報"], [r.summary]];
  const section = (title: string, items: string[]) => {
    if (items.length > 0) sections.push([`**${title}**`, ...items.map((i) => `- ${i}`)]);
  };
  section("Commits", r.commits.map((c) => `\`${c.sha}\` ${c.title}`));
  section("驗證", r.verification.map((v) => `\`${v.command}\` — ${v.result}`));
  section("卡點", r.blockers);
  section("待決定", r.decisions.map((d) => `${d.question}（選項：${d.options.join("／")}）`));
  return sections.map((s) => s.join("\n")).join("\n\n");
}
