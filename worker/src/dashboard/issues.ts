// Issue view logic, kept free of the DOM so it can be tested with `node --test`.

import { LIMITS, NO_STATUS, terminalLabel, type IssueBoard, type IssueItem, type IssuesData } from "../../../shared/protocol.ts";
import { isListed, onlineHosts, type Model } from "./model.ts";

const isStr = (v: unknown): v is string => typeof v === "string";

function isItem(v: unknown): v is IssueItem {
  if (typeof v !== "object" || v === null) return false;
  const i = v as Record<string, unknown>;
  return typeof i.id === "number" && isStr(i.title) && isStr(i.url) && isStr(i.updatedAt) && isStr(i.status);
}

/** The `data` of an `issues` result when it has the agent's shape, else undefined. */
export function asIssuesData(v: unknown): IssuesData | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const d = v as Record<string, unknown>;
  const b = d.board as Record<string, unknown> | null | undefined;
  const boardOk =
    typeof b === "object" && b !== null && Array.isArray(b.statuses) && b.statuses.every(isStr) && isStr(b.done) && typeof b.colors === "object" && b.colors !== null;
  if (!isStr(d.root) || (d.provider !== "github" && d.provider !== "gitlab") || !boardOk) return undefined;
  if (!Array.isArray(d.issues) || !d.issues.every(isItem)) return undefined;
  return v as IssuesData;
}

/** `GitHub · myAgent`: provider and the repository root's last path segment. */
export function issuesHeader(d: Pick<IssuesData, "root" | "provider">): string {
  const name = d.root.split("/").filter(Boolean).at(-1) ?? d.root;
  return `${d.provider === "github" ? "GitHub" : "GitLab"} · ${name}`;
}

export interface IssueGroup {
  status: string;
  issues: IssueItem[];
  /** Header colour, only when the board's value is a plain hex colour. */
  color?: string;
  /** The board's done status: dimmed and collapsed at first. */
  done: boolean;
}

const HEX_COLOR = /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/;

/** A board colour safe to put in a style, else undefined. */
export function safeColor(c: string | undefined): string | undefined {
  return typeof c === "string" && HEX_COLOR.test(c) ? c : undefined;
}

/** Groups in board order then NO_STATUS, without empty ones; issues by ascending id. */
export function groupIssues(board: IssueBoard, issues: readonly IssueItem[]): IssueGroup[] {
  const known = new Set(board.statuses);
  const order = [...board.statuses, NO_STATUS];
  return order.flatMap((status) => {
    const list = issues
      .filter((i) => (status === NO_STATUS ? !known.has(i.status) || i.status === NO_STATUS : i.status === status))
      .sort((a, b) => a.id - b.id);
    if (list.length === 0) return [];
    const g: IssueGroup = { status, issues: list, done: status === board.done && status !== NO_STATUS };
    const color = g.done ? undefined : safeColor(board.colors[status]);
    if (color) g.color = color;
    return [g];
  });
}

// The gl-issues mod's mention forms: /issues/N, /work_items/N, gl-N, #N, "issue N", "issue #N", "work item N", "票 N".
const MENTION = /(?:\/(?:work_items|issues)\/|\bgl-|#|(?:issue|work item|票) ?#?)(\d{1,5})\b/gi;

/** Issue numbers mentioned in a session name, Herdr name or path, in order of appearance. */
export function mentionedIssues(text: string): number[] {
  return [...text.matchAll(MENTION)].map((m) => Number(m[1]));
}

export interface IssueSession {
  host: string;
  address: string;
  label: string;
  status: string;
}

/** Listed sessions (Claude Code or tagged) on `host` inside `root` whose name, Herdr name or cwd mentions issue `id`. */
export function sessionsForIssue(m: Model, host: string, root: string, id: number): IssueSession[] {
  const h = m.hosts.get(host);
  if (!h) return [];
  const out: IssueSession[] = [];
  for (const t of h.terminals.values()) {
    if (!isListed(t)) continue;
    const cwd = t.cwd ?? "";
    if (cwd !== root && !cwd.startsWith(`${root}/`)) continue;
    if (![t.name, t.where, cwd].some((s) => typeof s === "string" && mentionedIssues(s).includes(id))) continue;
    out.push({ host, address: t.address, label: terminalLabel(t), status: t.status ?? "" });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}

/** `#<id> <title>`, cut to the agent's 64-character name limit with a trailing ellipsis. */
export function issueSessionName(id: number, title: string): string {
  const chars = [...`#${id} ${title}`];
  return chars.length <= LIMITS.maxSessionNameChars ? chars.join("") : `${chars.slice(0, LIMITS.maxSessionNameChars - 1).join("")}…`;
}

/** The issue view's host select: every online host, the view's own preselected (the first listed when it is offline). */
export function issueHostChoice(m: Model, viewHost: string): { hosts: string[]; preselect: string | undefined } {
  const hosts = onlineHosts(m);
  return { hosts, preselect: hosts.includes(viewHost) ? viewHost : hosts[0] };
}

/** True when ▶ would start on another host than the view's, so the view asks for a directory. */
export function issueNeedsCwd(view: { host: string }, chosen: string): boolean {
  return chosen !== view.host;
}

/** The `create` fields for ▶: beside the view's session on its own host, else in the trimmed directory; null when that is empty. */
export function issueStartParams(
  view: { host: string; target: string },
  chosen: string,
  cwd: string,
  id: number,
  title: string,
): { target?: string; cwd?: string; text: string; issue: number } | null {
  const text = issueSessionName(id, title);
  if (!issueNeedsCwd(view, chosen)) return { target: view.target, text, issue: id };
  const dir = cwd.trim();
  return dir ? { cwd: dir, text, issue: id } : null;
}

/**
 * The issue view's 目錄 field for one render. It is prefilled with the list's `root` when it becomes shown, or, when it
 * was shown before the list loaded, once the list arrives while it is still empty; after that the owner's text is kept.
 * `value` is set only when the field must be overwritten.
 */
export function issueCwdStep(
  state: { shown: boolean; prefilled: boolean },
  needed: boolean,
  root: string | undefined,
  current: string,
): { shown: boolean; prefilled: boolean; value?: string } {
  if (!needed) return { shown: false, prefilled: false };
  if (!state.shown) return root === undefined ? { shown: true, prefilled: false, value: "" } : { shown: true, prefilled: true, value: root };
  if (state.prefilled || root === undefined) return { shown: true, prefilled: state.prefilled };
  return current.trim() === "" ? { shown: true, prefilled: true, value: root } : { shown: true, prefilled: true };
}

/**
 * What the issue view's start row shows: the host select only with two or more online hosts, the 目錄 field whenever
 * the chosen host is not the view's (even as the only online host), and the row when either is shown.
 */
export function issueStartOnShown(hosts: number, needsCwd: boolean): { row: boolean; hostSelect: boolean; cwd: boolean } {
  const hostSelect = hosts >= 2;
  return { row: hostSelect || needsCwd, hostSelect, cwd: needsCwd };
}
