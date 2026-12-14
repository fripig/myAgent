// Session report display and actions, kept free of the page's globals so it can be tested with `node --test`.
// Every report string goes in as text (`textContent`), never parsed as HTML.

import { LIMITS, type ResultFrame, type SessionReport } from "../../../shared/protocol.ts";
import { issueHostChoice, issueNeedsCwd, issueStartParams } from "./issues.ts";
import { allRows, recapAge, type Model, type Row } from "./model.ts";

export type PostingLabel = "已貼" | "待確認" | "未貼";

/** Shown instead of a report when the latest block failed the format check. */
export const REPORT_INVALID = "回報格式錯誤";

/** Where the report is on the issue: 已貼 once it has a `postedUrl`, else 待確認 for `review` and 未貼 for `none`. */
export function postingLabel(r: Pick<SessionReport, "post" | "postedUrl">): PostingLabel {
  if (r.postedUrl !== undefined) return "已貼";
  return r.post === "review" ? "待確認" : r.post === "posted" ? "已貼" : "未貼";
}

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = doc.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** The posting label (or 回報格式錯誤), as its own element. */
function labelNode(doc: Document, r: Pick<Row, "report" | "reportInvalid">): HTMLElement {
  const label = r.report ? postingLabel(r.report) : REPORT_INVALID;
  const span = el(doc, "span", "report-label", label);
  span.setAttribute("data-post", r.report ? (r.report.postedUrl !== undefined ? "posted" : r.report.post) : "invalid");
  return span;
}

/** The row's report line: posting label, summary (clamped to two lines by CSS) and age; null without a report. */
export function reportRowNode(doc: Document, r: Pick<Row, "report" | "reportInvalid">, now: number): HTMLElement | null {
  if (!r.report && r.reportInvalid === undefined) return null;
  const line = el(doc, "div", "report");
  line.append(labelNode(doc, r));
  if (r.report) line.append(" ", el(doc, "span", "report-text", r.report.summary));
  line.append(" ", el(doc, "span", "recap-age", recapAge(r.report?.at ?? r.reportInvalid!, now)));
  return line;
}

/** A titled list in the panel's report, or nothing when `items` is empty. */
function section<T>(doc: Document, title: string, items: readonly T[], item: (t: T) => (Node | string)[]): HTMLElement[] {
  if (items.length === 0) return [];
  const box = el(doc, "div", "report-section");
  const ul = el(doc, "ul", "report-list");
  for (const t of items) {
    const li = el(doc, "li", "");
    li.append(...item(t));
    ul.append(li);
  }
  box.append(el(doc, "h3", "", title), ul);
  return [box];
}

/** What the panel's report does when pressed; option buttons are inert without `onOption`. */
export interface PanelActions {
  onOption?: (question: string, option: string) => void;
}

/** The panel's whole report: label, #issue, age and posted link, summary, then each non-empty list; null without one. */
export function reportPanelNode(doc: Document, r: Pick<Row, "report" | "reportInvalid">, now: number, actions: PanelActions = {}): HTMLElement | null {
  if (!r.report && r.reportInvalid === undefined) return null;
  const box = el(doc, "div", "panel-report");
  const head = el(doc, "div", "report-head");
  head.append(labelNode(doc, r));
  const rep = r.report;
  if (rep && rep.issue !== null) head.append(" ", el(doc, "span", "report-issue", `#${rep.issue}`));
  head.append(" ", el(doc, "span", "recap-age", recapAge(rep?.at ?? r.reportInvalid!, now)));
  if (rep?.postedUrl?.startsWith("https://")) {
    const a = el(doc, "a", "report-link", "issue 留言");
    a.href = rep.postedUrl;
    a.target = "_blank";
    a.rel = "noopener";
    head.append(" ", a);
  }
  box.append(head);
  if (!rep) return box;
  box.append(el(doc, "p", "report-summary", rep.summary));
  box.append(
    ...section(doc, "Commits", rep.commits, (c) => [el(doc, "code", "", c.sha), " ", c.title]),
    ...section(doc, "驗證", rep.verification, (v) => [el(doc, "code", "", v.command), " → ", v.result]),
    ...section(doc, "卡住", rep.blockers, (b) => [b]),
    ...section(doc, "待決定", rep.decisions, (d) => [el(doc, "p", "report-q", d.question), ...d.options.map((o) => optionButton(doc, o, () => actions.onOption?.(d.question, o)))]),
  );
  return box;
}

function optionButton(doc: Document, option: string, onclick: () => void): HTMLButtonElement {
  const b = el(doc, "button", "report-option", option);
  b.type = "button";
  b.onclick = onclick;
  return b;
}

// ---------- inbox and decisions ----------

/** `localStorage` key for the report ids this browser answered a decision of. */
export const ANSWERED_KEY = "csr.answeredReports";

/** Stored answered ids, oldest first, at most the latest `LIMITS.maxAnsweredReports`; anything unreadable is none. */
export function parseAnswered(text: string | null): string[] {
  if (text === null) return [];
  try {
    const v: unknown = JSON.parse(text);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(-LIMITS.maxAnsweredReports) : [];
  } catch {
    return [];
  }
}

/** `ids` with `id` moved to (or added at) the end, cut to the latest `LIMITS.maxAnsweredReports`. */
export function addAnswered(ids: readonly string[], id: string): string[] {
  return [...ids.filter((x) => x !== id), id].slice(-LIMITS.maxAnsweredReports);
}

/** True when the report waits for the owner: `review` not yet posted, or decisions not answered in this browser. */
export function inReportInbox(r: SessionReport, answered: ReadonlySet<string>): boolean {
  return (r.post === "review" && r.postedUrl === undefined) || (r.decisions.length > 0 && !answered.has(r.id));
}

export interface InboxEntry {
  host: string;
  address: string;
  label: string;
  summary: string;
  report: SessionReport;
}

/** The 待處理回報 group: every listed terminal whose report waits for the owner, by host then label (filters do not apply). */
export function reportInbox(m: Model, answered: ReadonlySet<string>): InboxEntry[] {
  return allRows(m)
    .filter((r) => r.report !== undefined && inReportInbox(r.report, answered))
    .sort((a, b) => a.host.localeCompare(b.host) || a.label.localeCompare(b.label) || a.address.localeCompare(b.address))
    .map((r) => ({ host: r.host, address: r.address, label: r.label, summary: r.report!.summary, report: r.report! }));
}

/** The `send` for a decision option: `<question> → <option>`, cut to the send text limit (code points). */
export function decisionFrame(host: string, target: string, question: string, option: string) {
  const text = [...`${question} → ${option}`].slice(0, LIMITS.maxTextChars).join("");
  return { type: "cmd" as const, host, action: "send" as const, target, text };
}

// ---------- posting ("Post a report from the dashboard") ----------

/** Shown while a `post-report` waits for its result. */
export const POSTING = "貼出中…";

/** The 「貼到 issue」 outcome for one report: in flight, posted (with the comment link) or the error. */
export interface PostState {
  busy: boolean;
  kind: "pending" | "ok" | "error";
  text: string;
  /** The comment URL from an `ok` result, only when it starts with `https://`. */
  url?: string;
}

export function postPending(): PostState {
  return { busy: true, kind: "pending", text: POSTING };
}

/** After a `post-report` result: the link on success, else the error code (and detail); either way no longer busy. */
export function postResult(r: ResultFrame): PostState {
  if (!r.ok) return { busy: false, kind: "error", text: r.detail ? `${r.error}: ${r.detail}` : r.error };
  const url = (r.data as { url?: unknown } | null)?.url;
  const s: PostState = { busy: false, kind: "ok", text: "已貼到 issue" };
  if (typeof url === "string" && url.startsWith("https://")) s.url = url;
  return s;
}

/** True when the report can be posted from the dashboard: it names an issue and waits for review, unposted. */
export function canPostReport(r: SessionReport): boolean {
  return r.issue !== null && r.post === "review" && r.postedUrl === undefined;
}

/** 「貼到 issue」: shown while the report can be posted and was not just posted here; disabled while in flight. */
export function postButton(r: SessionReport, s?: PostState): { shown: boolean; disabled: boolean } {
  return { shown: canPostReport(r) && s?.kind !== "ok", disabled: s?.busy === true };
}

/** The `post-report` command for the report in `target`'s session. */
export function postReportFrame(host: string, target: string, r: SessionReport) {
  return { type: "cmd" as const, host, action: "post-report" as const, target, text: r.id };
}

// ---------- hand-off ("Hand off a report's issue"), reusing the issue view's ▶ logic ----------

/** Shown beside 「貼到 issue」 while the hand-off form is open for a report the next session cannot read yet. */
export const HANDOFF_REMINDER = "這份回報還沒貼到 issue，下一手看不到。";

/** 「接手」 is offered when the report names an issue. */
export function canHandOff(r: SessionReport): boolean {
  return r.issue !== null;
}

/** True when the report is still only on the dashboard: `review` without a `postedUrl`. */
export function handoffReminder(r: SessionReport): boolean {
  return r.post === "review" && r.postedUrl === undefined;
}

/** The host select: every online host A→Z, the terminal's own preselected (the first listed when it is offline). */
export function handoffChoice(m: Model, host: string): { hosts: string[]; preselect: string | undefined } {
  return issueHostChoice(m, host);
}

/** True when the new session would start on another host than the terminal's, so the form asks for a directory. */
export function handoffNeedsCwd(row: Pick<Row, "host">, chosen: string): boolean {
  return issueNeedsCwd(row, chosen);
}

/** The 目錄 field's starting value: the terminal's Claude Code directory, else its own `cwd`. */
export function handoffPrefill(row: Pick<Row, "dir" | "cwd">): string {
  return row.dir ?? row.cwd;
}

/** 開始 is enabled while connected, the chosen host is online, and the 目錄 field (when shown) is not blank. */
export function handoffCanStart(m: Model, row: Pick<Row, "host">, chosen: string | undefined, cwd: string, connected: boolean): boolean {
  if (!connected || chosen === undefined || !handoffChoice(m, row.host).hosts.includes(chosen)) return false;
  return !handoffNeedsCwd(row, chosen) || cwd.trim() !== "";
}

/** The `create` for 開始: `#<issue> 接手` beside the terminal on its host, else in the trimmed directory; null when that is blank. */
export function handoffFrame(row: Pick<Row, "host" | "address">, chosen: string, cwd: string, issue: number) {
  const params = issueStartParams({ host: row.host, target: row.address }, chosen, cwd, issue, "接手");
  return params ? { type: "cmd" as const, host: chosen, action: "create" as const, ...params } : null;
}
