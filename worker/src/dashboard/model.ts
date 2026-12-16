// Dashboard state, kept free of the DOM so it can be tested with `node --test`.

import { needsInput, REPORT_POSTS, terminalLabel, type Frame, type LauncherInfo, type ResultFrame, type MouseEvent, type SessionReport, type TermFrame, type Terminal } from "../../../shared/protocol.ts";

export interface HostState {
  online: boolean;
  terminals: Map<string, Terminal>;
  /** Launch options from the host's latest snapshot (empty until one carries them). */
  launchers: LauncherInfo[];
  defaultLauncher?: string;
}

/** A terminal the dashboard lists: Claude Code, or one a host's non-Claude launcher tagged. */
export function isListed(t: Terminal): boolean {
  return t.agent === "claude-code" || (typeof t.launcher === "string" && t.launcher !== "");
}

export interface Model {
  hosts: Map<string, HostState>;
}

export function emptyModel(): Model {
  return { hosts: new Map() };
}

function hostState(m: Model, host: string): HostState {
  let h = m.hosts.get(host);
  if (!h) {
    // A host is offline until the hub says its agent is connected.
    h = { online: false, terminals: new Map(), launchers: [] };
    m.hosts.set(host, h);
  }
  return h;
}

/** Fold one frame from the hub into the model. Results are handled by the caller. */
export function applyFrame(m: Model, f: Frame): void {
  if (f.type === "snapshot" && typeof f.host === "string" && Array.isArray(f.terminals)) {
    const h = hostState(m, f.host);
    h.terminals = new Map(f.terminals.map((t) => [t.address, t]));
    h.launchers = Array.isArray(f.launchers) ? f.launchers.filter((l) => typeof l?.id === "string" && typeof l?.label === "string") : [];
    h.defaultLauncher = typeof f.defaultLauncher === "string" ? f.defaultLauncher : undefined;
  } else if (f.type === "status" && typeof f.host === "string" && f.terminal) {
    hostState(m, f.host).terminals.set(f.terminal.address, f.terminal);
  } else if (f.type === "agent" && typeof f.host === "string") {
    hostState(m, f.host).online = f.online === true;
  }
}

export interface Row {
  host: string;
  address: string;
  label: string;
  status: string;
  statusMsg?: string;
  /** Latest Claude Code recap of the session, as the host agent sent it. */
  recap?: string;
  /** When `recap` was written, epoch ms. */
  recapAt?: number;
  /** Latest session report, as the host agent sent it (lists always arrays). */
  report?: SessionReport;
  /** When the latest report block failed the format check, epoch ms (then no `report`). */
  reportInvalid?: number;
  /** Label of the launcher that started a tagged (non-Claude) session. */
  launcherLabel?: string;
  online: boolean;
  cwd: string;
  /** Claude Code's own directory, when the host agent reported it (`cwd` is the terminal's). */
  dir?: string;
  turn: number;
  workspace: string;
  /** Claude Code's own session name, as the host agent sent it. */
  sessionName?: string;
}

export type GroupBy = "host" | "workspace" | "status";
export type SortBy = "name" | "status" | "turn";

export interface ListOptions {
  groupBy: GroupBy;
  sortBy: SortBy;
  query: string;
  statuses: string[];
  hosts: string[];
  hideIdle: boolean;
  /** Collapsed groups as `<groupBy>:<group key>`. */
  collapsed: string[];
}

export const DEFAULT_OPTIONS: ListOptions = { groupBy: "workspace", sortBy: "name", query: "", statuses: [], hosts: [], hideIdle: false, collapsed: [] };

/** Order for status groups and the status sort; anything else ranks after these. */
export const STATUS_RANK: readonly string[] = ["blocked", "working", "idle", "done"];

export interface Group {
  key: string;
  title: string;
  /** Set only when grouping by host. */
  online?: boolean;
  /** Shown as its header only; always false while the search box has text. */
  collapsed: boolean;
  rows: Row[];
}

export interface View {
  needsInput: Row[];
  groups: Group[];
  hostStates: { host: string; online: boolean }[];
  shown: number;
  total: number;
}

/** How long ago a recap was written: 剛剛, N 分鐘前, N 小時前 or N 天前 (N rounded down; a future time reads 剛剛). */
export function recapAge(recapAt: number, now: number): string {
  const minutes = Math.floor((now - recapAt) / 60_000);
  if (minutes < 1) return "剛剛";
  if (minutes < 60) return `${minutes} 分鐘前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小時前`;
  return `${Math.floor(hours / 24)} 天前`;
}

/** Herdr workspace: `where` before the first " / ", else `name`, else the last `cwd` segment, else the address. */
export function workspaceOf(t: Pick<Terminal, "where" | "name" | "cwd" | "address">): string {
  if (t.where) {
    const i = t.where.indexOf(" / ");
    const w = (i < 0 ? t.where : t.where.slice(0, i)).trim();
    if (w) return w;
  }
  if (t.name) return t.name;
  return (t.cwd ?? "").split("/").filter(Boolean).at(-1) ?? t.address;
}

const byLabel = (a: Row, b: Row) => a.label.localeCompare(b.label) || a.host.localeCompare(b.host) || a.address.localeCompare(b.address);

function groupKey(r: Row, by: GroupBy): string {
  return by === "host" ? r.host : by === "workspace" ? r.workspace : r.status;
}

const statusTitle = (s: string) => s || "?";

function compareGroupKeys(by: GroupBy) {
  return (a: string, b: string) => (by === "status" ? statusRank(a) - statusRank(b) : 0) || statusTitle(a).localeCompare(statusTitle(b));
}

function statusRank(s: string): number {
  const i = STATUS_RANK.indexOf(s);
  return i < 0 ? STATUS_RANK.length : i;
}

const IDLE_STATUSES: readonly string[] = ["idle", "done"];

/** Whether any filter (not grouping or sort) narrows the list. */
export function filtersActive(o: ListOptions): boolean {
  return o.query.trim() !== "" || o.statuses.length > 0 || o.hosts.length > 0 || o.hideIdle;
}

/** The same options with every filter reset; grouping and sort are kept. */
export function clearFilters(o: ListOptions): ListOptions {
  return { ...o, query: "", statuses: [], hosts: [], hideIdle: false };
}

function matches(r: Row, o: ListOptions): boolean {
  if (o.statuses.length > 0 && !o.statuses.includes(r.status)) return false;
  if (o.hosts.length > 0 && !o.hosts.includes(r.host)) return false;
  if (o.hideIdle && IDLE_STATUSES.includes(r.status)) return false;
  const q = o.query.trim().toLowerCase();
  return q === "" || [r.label, r.cwd, r.address, r.host, r.sessionName ?? ""].some((f) => f.toLowerCase().includes(q));
}

function rowOrder(by: SortBy): (a: Row, b: Row) => number {
  if (by === "status") return (a, b) => statusRank(a.status) - statusRank(b.status) || byLabel(a, b);
  if (by === "turn") return (a, b) => b.turn - a.turn || byLabel(a, b);
  return byLabel;
}

const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** A terminal's `report` when it has the agent's core shape (lists defaulted to empty), else undefined. */
function asReport(v: unknown): SessionReport | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const r = v as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.summary !== "string" || typeof r.at !== "number" || !(REPORT_POSTS as readonly unknown[]).includes(r.post)) return undefined;
  const out: SessionReport = {
    id: r.id,
    at: r.at,
    issue: typeof r.issue === "number" ? r.issue : null,
    summary: r.summary,
    commits: list(r.commits),
    verification: list(r.verification),
    blockers: list(r.blockers),
    decisions: list(r.decisions),
    post: r.post as SessionReport["post"],
  };
  if (typeof r.url === "string") out.url = r.url;
  // `""` means the agent posted it but the CLI printed no URL: still posted.
  if (typeof r.postedUrl === "string") out.postedUrl = r.postedUrl;
  return out;
}

/** The row's Claude Code session name, unless the label already shows it. */
function shownSessionName(r: Row | undefined): string {
  return r?.sessionName && !r.label.includes(r.sessionName) ? r.sessionName : "";
}

/** A session row's second line: host (when shown), session name, launcher label, then status message or address. */
export function rowSubLine(r: Row, showHost: boolean): string {
  return [showHost ? r.host : "", shownSessionName(r), r.launcherLabel ?? "", r.statusMsg ?? r.address].filter(Boolean).join(" · ");
}

/** The session panel's meta line: host, session name, address and status (已結束 once the session is no longer listed). */
export function panelMetaLine(host: string, address: string, r: Row | undefined): string {
  const name = shownSessionName(r);
  return `${host} · ${name ? `${name} · ` : ""}${address} · ${r?.status ?? "已結束"}`;
}

/** Every listed terminal (Claude Code or tagged) as a row, unfiltered. */
export function allRows(m: Model): Row[] {
  const rows: Row[] = [];
  for (const [host, h] of m.hosts) {
    for (const t of h.terminals.values()) {
      if (!isListed(t)) continue;
      const row: Row = {
        host,
        address: t.address,
        label: terminalLabel(t),
        status: t.status ?? "",
        online: h.online,
        cwd: t.cwd ?? "",
        turn: typeof t.turn === "number" ? t.turn : 0,
        workspace: workspaceOf(t),
      };
      if (t.statusMsg) row.statusMsg = t.statusMsg;
      if (typeof t.sessionName === "string" && t.sessionName !== "") row.sessionName = t.sessionName;
      if (typeof t.dir === "string" && t.dir !== "") row.dir = t.dir;
      if (typeof t.recap === "string" && t.recap !== "") {
        row.recap = t.recap;
        if (typeof t.recapAt === "number" && Number.isFinite(t.recapAt)) row.recapAt = t.recapAt;
      }
      const report = asReport(t.report);
      if (report) row.report = report;
      else if (typeof t.reportInvalid === "number" && Number.isFinite(t.reportInvalid)) row.reportInvalid = t.reportInvalid;
      if (t.launcher) row.launcherLabel = h.launchers.find((l) => l.id === t.launcher)?.label ?? t.launcher;
      rows.push(row);
    }
  }
  return rows;
}

/** The row for one terminal regardless of list options, if it is still listed. */
export function findRow(m: Model, host: string, address: string): Row | undefined {
  return allRows(m).find((r) => r.host === host && r.address === address);
}

/** Claude Code terminals grouped, filtered and sorted per `opts`, with the ones needing input pinned on top. */
export function view(m: Model, opts: ListOptions = DEFAULT_OPTIONS): View {
  const rows = allRows(m);
  const pinned = rows.filter((r) => needsInput(r)).sort((a, b) => a.host.localeCompare(b.host) || byLabel(a, b));
  const hostStates = [...m.hosts.keys()].sort().map((host) => ({ host, online: m.hosts.get(host)!.online }));

  const shown = rows.filter((r) => matches(r, opts));
  const byKey = new Map<string, Row[]>();
  for (const r of shown) {
    const k = groupKey(r, opts.groupBy);
    let list = byKey.get(k);
    if (!list) byKey.set(k, (list = []));
    list.push(r);
  }
  // An offline host keeps its header under host grouping even when the filters leave it empty.
  if (opts.groupBy === "host") for (const h of hostStates) if (!h.online && !byKey.has(h.host)) byKey.set(h.host, []);
  const searching = opts.query.trim() !== "";
  const collapsedKeys = new Set(opts.collapsed);
  const groups: Group[] = [...byKey.keys()].sort(compareGroupKeys(opts.groupBy)).map((key) => {
    const g: Group = {
      key,
      title: opts.groupBy === "status" ? statusTitle(key) : key,
      collapsed: !searching && collapsedKeys.has(collapseKey(opts.groupBy, key)),
      rows: byKey.get(key)!.sort(rowOrder(opts.sortBy)),
    };
    if (opts.groupBy === "host") g.online = m.hosts.get(key)!.online;
    return g;
  });
  return { needsInput: pinned, groups, hostStates, shown: shown.length, total: rows.length };
}

// ---------- collapsed groups ----------

/** The stored key of a group: collapsing workspace `macbook` leaves host `macbook` alone. */
export function collapseKey(groupBy: GroupBy, key: string): string {
  return `${groupBy}:${key}`;
}

export function toggleCollapsed(o: ListOptions, key: string): ListOptions {
  return { ...o, collapsed: o.collapsed.includes(key) ? o.collapsed.filter((k) => k !== key) : [...o.collapsed, key] };
}

/** Collapse every given group of the current grouping, keeping other groupings' entries. */
export function collapseAll(o: ListOptions, groups: readonly Group[]): ListOptions {
  const add = groups.map((g) => collapseKey(o.groupBy, g.key)).filter((k) => !o.collapsed.includes(k));
  return { ...o, collapsed: [...o.collapsed, ...add] };
}

/** Expand every group of the current grouping, keeping other groupings' entries. */
export function expandAll(o: ListOptions): ListOptions {
  const prefix = `${o.groupBy}:`;
  return { ...o, collapsed: o.collapsed.filter((k) => !k.startsWith(prefix)) };
}

/** Header suffix: `· 5`, or `· 5（2 working、1 blocked）` when any row is working or blocked. */
export function groupSummary(g: Group): string {
  const parts = (["working", "blocked"] as const)
    .map((s) => [s, g.rows.filter((r) => r.status === s).length] as const)
    .filter(([, n]) => n > 0)
    .map(([s, n]) => `${n} ${s}`);
  return parts.length ? `· ${g.rows.length}（${parts.join("、")}）` : `· ${g.rows.length}`;
}

// ---------- list preferences ----------

/** `localStorage` key for the list choices (the search text is never stored). */
export const PREFS_KEY = "csr.listPrefs";

export type ListPrefs = Omit<ListOptions, "query">;

const GROUP_BYS: readonly GroupBy[] = ["host", "workspace", "status"];
const SORT_BYS: readonly SortBy[] = ["name", "status", "turn"];

/** Stored collapsed entries kept; ~18 groups exist today, so this only stops unbounded growth. */
export const MAX_COLLAPSED = 200;
// The status group of rows with an empty status ("?") has the empty key, so `status:` alone is valid.
const COLLAPSE_KEY = /^(?:(?:host|workspace):.+|status:.*)$/s;

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** Stored choices, each field falling back to its default when missing or invalid. */
export function parsePrefs(text: string | null, defaultOptions: ListOptions = DEFAULT_OPTIONS): ListPrefs {
  const { query: _query, ...defaults } = defaultOptions;
  let o: unknown;
  try {
    o = text === null ? null : JSON.parse(text);
  } catch {
    o = null;
  }
  if (typeof o !== "object" || o === null || Array.isArray(o) || (o as { v?: unknown }).v !== 1) return { ...defaults };
  const r = o as Record<string, unknown>;
  return {
    groupBy: GROUP_BYS.includes(r.groupBy as GroupBy) ? (r.groupBy as GroupBy) : defaults.groupBy,
    sortBy: SORT_BYS.includes(r.sortBy as SortBy) ? (r.sortBy as SortBy) : defaults.sortBy,
    statuses: strings(r.statuses),
    hosts: strings(r.hosts),
    hideIdle: r.hideIdle === true,
    collapsed: strings(r.collapsed).filter((k) => COLLAPSE_KEY.test(k)).slice(0, MAX_COLLAPSED),
  };
}

/** Defaults on a space page: as on the main page, but grouped by host. */
export const SPACE_DEFAULT_OPTIONS: ListOptions = { ...DEFAULT_OPTIONS, groupBy: "host" };

/** Whether the page runs as the installed app (no browser toolbar, so no reload control of its own). */
export function isStandalone(env: { matchMedia?: (q: string) => { matches: boolean }; standalone?: unknown }): boolean {
  return env.standalone === true || Boolean(env.matchMedia?.("(display-mode: standalone)").matches);
}

/** The space a page shows, from its `space` query parameter (trimmed); null for the main page. */
export function spaceFromQuery(search: string): string | null {
  const space = new URLSearchParams(search).get("space")?.trim() ?? "";
  return space === "" ? null : space;
}

/** The URL of a space page. */
export function spaceUrl(space: string): string {
  return `/?space=${encodeURIComponent(space)}`;
}

/** The `localStorage` key for a page's list choices: the main page's, or one space's. */
export function prefsKey(space: string | null): string {
  return space === null ? PREFS_KEY : `${PREFS_KEY}.space:${space}`;
}

/** The model as a space page sees it: every host and its state, only the space's terminals. */
export function spaceModel(m: Model, space: string): Model {
  const hosts = new Map<string, HostState>();
  for (const [host, h] of m.hosts) {
    hosts.set(host, { ...h, terminals: new Map([...h.terminals].filter(([, t]) => workspaceOf(t) === space)) });
  }
  return { hosts };
}

/** The choices to store, without the search text. */
export function serializePrefs(o: ListOptions): string {
  return JSON.stringify({ v: 1, groupBy: o.groupBy, sortBy: o.sortBy, statuses: o.statuses, hosts: o.hosts, hideIdle: o.hideIdle, collapsed: o.collapsed });
}

/** `HH:MM:SS` on a 0–23 clock for 更新於 lines (`hour12: false` may give `24:05:00` after midnight). */
export function clockTime(d: Date): string {
  return d.toLocaleTimeString("zh-TW", { hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

/** Reconnect delays for the page: 1 s doubling up to 30 s. */
export function reconnectDelay(attempt: number): number {
  return Math.min(1000 * 2 ** attempt, 30_000);
}

// ---------- input feedback ----------

/** Shown while an input action waits for its result. */
export const PENDING_FEEDBACK = "送出中…";

const KEY_LABELS: Record<string, string> = { up: "↑", down: "↓", tab: "Tab", enter: "Enter", esc: "Esc", end: "End" };

export interface Feedback {
  kind: "ok" | "error";
  text: string;
}

/** Longest answer label shown in the feedback line before it is cut with `…`. */
export const ANSWER_LABEL_MAX = 30;

/**
 * The feedback line for a finished `key`, `send` or `interrupt` action; `answerLabel` is the
 * answer card button that sent the key, shown instead of the key's own label.
 */
export function actionFeedback(action: "key" | "send" | "interrupt", key: string | undefined, r: ResultFrame, answerLabel?: string): Feedback {
  if (!r.ok) return { kind: "error", text: r.detail ? `${r.error}: ${r.detail}` : r.error };
  if (answerLabel !== undefined) {
    const chars = [...answerLabel];
    const shown = chars.length > ANSWER_LABEL_MAX ? `${chars.slice(0, ANSWER_LABEL_MAX).join("")}…` : answerLabel;
    return { kind: "ok", text: `已送出 ${shown}` };
  }
  const label = action === "send" ? "prompt" : action === "interrupt" ? "中斷" : (KEY_LABELS[key ?? ""] ?? key ?? "");
  return { kind: "ok", text: `已送出 ${label}` };
}

// ---------- create and close ----------

/** Online hosts that have a row in the group, A→Z: where "＋" can start a session. */
export function createHostsFor(g: Group): string[] {
  return [...new Set(g.rows.filter((r) => r.online).map((r) => r.host))].sort();
}

/** The session a new one starts beside: the group's first row on that host, in the shown order. */
export function siblingFor(g: Group, host: string): Row | undefined {
  return g.rows.find((r) => r.host === host && r.online);
}

/**
 * The agent select for `host`: its launch options in snapshot order with the default preselected
 * (the first option when the default is not listed); null when it offers one option or none.
 */
/** Whether `host` reports that launcher `id`'s account folder lacks the csr-report skill. */
export function missingReportSkill(m: Model, host: string, id: string): boolean {
  return m.hosts.get(host)?.launchers.find((l) => l.id === id)?.reportSkill === false;
}

/** Whether the create form warns about a missing csr-report skill for `host`. */
export function skillNotice(m: Model, host: string, chosen: string | undefined): boolean {
  const h = m.hosts.get(host);
  if (!h || h.launchers.length === 0) return false;
  // With no select shown the host's default (or first) launcher is what `create` will use.
  const id = chosen ?? (h.launchers.some((l) => l.id === h.defaultLauncher) ? h.defaultLauncher! : h.launchers[0]!.id);
  return missingReportSkill(m, host, id);
}

export function launcherChoices(m: Model, host: string): { options: LauncherInfo[]; selected: string } | null {
  const h = m.hosts.get(host);
  if (!h || h.launchers.length < 2) return null;
  const selected = h.launchers.some((l) => l.id === h.defaultLauncher) ? h.defaultLauncher! : h.launchers[0]!.id;
  return { options: h.launchers, selected };
}

/** Every online host, A→Z: where a new session can start (beside a sibling, or in a named directory). */
export function onlineHosts(m: Model): string[] {
  return [...m.hosts].filter(([, h]) => h.online).map(([name]) => name).sort();
}

/**
 * The session whose directory the top bar's Issues and Spectra query for `workspace`: the selected one when it is
 * listed, in the workspace and online; else the smallest address (string order) on the first online host (A→Z)
 * with a session in the workspace; else null.
 */
export function workspaceSource(m: Model, workspace: string, selected: { host: string; address: string } | null): { host: string; address: string } | null {
  const rows = allRows(m).filter((r) => r.workspace === workspace && r.online);
  if (selected && rows.some((r) => r.host === selected.host && r.address === selected.address)) return { host: selected.host, address: selected.address };
  for (const host of onlineHosts(m)) {
    const addresses = rows.filter((r) => r.host === host).map((r) => r.address).sort();
    if (addresses.length > 0) return { host, address: addresses[0] };
  }
  return null;
}

/** The "＋" form's host select: every online host, preselecting the first with a row in the group, else the first listed. */
export function createHostChoice(m: Model, g: Group): { hosts: string[]; preselect: string | undefined } {
  const hosts = onlineHosts(m);
  return { hosts, preselect: createHostsFor(g)[0] ?? hosts[0] };
}

/** True when `host` has no online row in the group, so the form asks for a directory. */
export function needsCwd(g: Group, host: string): boolean {
  return siblingFor(g, host) === undefined;
}

/** The 目錄 field's starting value: the group's first row in shown order, its Claude Code `dir`, else its `cwd`. */
export function cwdPrefill(g: Group): string {
  const first = g.rows[0];
  return first?.dir ?? first?.cwd ?? "";
}

/** Where `create` starts on `host`: beside its first row in the group, else in the trimmed directory; null when that is empty. */
export function createDestination(g: Group, host: string, cwd: string): { target: string } | { cwd: string } | null {
  const sibling = siblingFor(g, host);
  if (sibling) return { target: sibling.address };
  const dir = cwd.trim();
  return dir ? { cwd: dir } : null;
}

/** The `create` fields: `target` or `cwd`, `text` only for a non-empty name, `launcher` only when the select was shown. */
export function createParams(
  to: string | { target: string } | { cwd: string },
  name: string,
  launcher: string | undefined,
): { target?: string; cwd?: string; text?: string; launcher?: string } {
  const p: { target?: string; cwd?: string; text?: string; launcher?: string } = typeof to === "string" ? { target: to } : { ...to };
  const trimmed = name.trim();
  if (trimmed) p.text = trimmed;
  if (launcher !== undefined) p.launcher = launcher;
  return p;
}

const errorText = (r: Extract<ResultFrame, { ok: false }>) => (r.detail ? `${r.error}: ${r.detail}` : r.error);

export function createFeedback(r: ResultFrame): Feedback {
  return r.ok ? { kind: "ok", text: "已建立" } : { kind: "error", text: errorText(r) };
}

/** After a `create` result: close the form (and select the new session) only on success. */
export function afterCreate(r: ResultFrame): { closeForm: boolean; select?: string } {
  if (!r.ok) return { closeForm: false };
  const address = (r.data as { address?: unknown } | null)?.address;
  return typeof address === "string" && address !== "" ? { closeForm: true, select: address } : { closeForm: true };
}

/** After a `close` result: leave the panel only on success. */
export function afterClose(r: ResultFrame): { deselect: boolean } {
  return { deselect: r.ok };
}

/** How long a first 關閉 tap stays armed. */
export const CLOSE_ARM_MS = 3000;

/** One 關閉 tap: the first arms, a second within CLOSE_ARM_MS fires (and disarms), a later one re-arms. */
export function armStep(state: { armedAt: number | null }, now: number): { fire: boolean; armedAt: number | null } {
  if (state.armedAt !== null && now - state.armedAt <= CLOSE_ARM_MS) return { fire: true, armedAt: null };
  return { fire: false, armedAt: now };
}

export function closeFeedback(r: ResultFrame, label: string): Feedback {
  return r.ok ? { kind: "ok", text: `已關閉 ${label}` } : { kind: "error", text: errorText(r) };
}

// ---------- live screen ----------

export interface WatchKey {
  host: string;
  target: string;
}

/** What to send when the selected session or page visibility changes, given what is watched now. */
export function watchPlan(
  watching: WatchKey | null,
  next: { selected: WatchKey | null; visible: boolean },
): { watch?: WatchKey; unwatch?: WatchKey } {
  const want = next.visible ? next.selected : null;
  const same = (a: WatchKey | null, b: WatchKey | null) => a !== null && b !== null && a.host === b.host && a.target === b.target;
  if (same(watching, want) || (watching === null && want === null)) return {};
  const plan: { watch?: WatchKey; unwatch?: WatchKey } = {};
  if (watching) plan.unwatch = watching;
  if (want) plan.watch = want;
  return plan;
}

/** Watches retried for one selected session after `target_not_allowed` refusals. */
export const MAX_WATCH_RETRIES = 3;

export interface WatchRetry extends WatchKey {
  /** Retries still allowed for this session. */
  left: number;
}

/**
 * A refused `watch` is retried only for `target_not_allowed`: a terminal created moments ago is still
 * a shell to herdr-core (agent `zsh`) for a fraction of a second, so the host refuses it until
 * `claude` is recognised. Retries for the same session share one budget; null means give up.
 */
export function retryAfterRefusal(key: WatchKey, r: ResultFrame, prev: WatchRetry | null): WatchRetry | null {
  if (r.ok || r.error !== "target_not_allowed") return null;
  const left = prev && prev.host === key.host && prev.target === key.target ? prev.left : MAX_WATCH_RETRIES;
  return left > 0 ? { host: key.host, target: key.target, left } : null;
}

/** Retry now: the refused session is still selected, nothing is watched, and the host lists it. */
export function shouldRetryWatch(retry: WatchRetry | null, selected: WatchKey | null, watching: WatchKey | null, listed: boolean): boolean {
  if (!retry || retry.left <= 0 || watching !== null || !listed) return false;
  return selected !== null && selected.host === retry.host && selected.target === retry.target;
}

// ---------- term frames ----------

/** What the page has applied to its emulator: the last `seq` and the size it is set to. */
export interface TermState {
  seq: number;
  cols: number;
  rows: number;
}

export type TermStep = { kind: "reset" | "write"; next: TermState; resize: boolean } | { kind: "resync" };

/**
 * How to apply a `term` frame: "reset" clears the emulator first (accepted whatever came before),
 * "write" only when the frame follows the last applied `seq`, otherwise "resync" (re-watch).
 * `resize` says whether the emulator must change size before the data is written.
 */
export function applyTermFrame(state: TermState | null, f: TermFrame): TermStep {
  const next = { seq: f.seq, cols: f.cols, rows: f.rows };
  if (f.reset) return { kind: "reset", next, resize: true };
  if (!state || f.seq !== state.seq + 1) return { kind: "resync" };
  return { kind: "write", next, resize: f.cols !== state.cols || f.rows !== state.rows };
}

/** A frame's base64 `data` as the raw bytes the emulator expects. */
export function termBytes(data: string): Uint8Array {
  const bin = atob(data);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Monospace advance per column, in em. */
const CHAR_EM = 0.6;
/** Largest automatic-mode size ("Screen font size control"). */
export const SCREEN_FONT_PX = 20;
export const SCREEN_MIN_FONT_PX = 6;

/** Font size that fits `cols` columns into `widthPx`, between the minimum and the automatic-mode maximum. */
export function fitFontSize(widthPx: number, cols: number): number {
  const fit = widthPx / (cols * CHAR_EM);
  return Math.max(SCREEN_MIN_FONT_PX, Math.min(SCREEN_FONT_PX, fit));
}

// ---------- mouse input on the screen ----------

/** Where the emulator's cells are on the page, and how many there are. */
export interface ScreenGrid {
  left: number;
  top: number;
  cellWidth: number;
  cellHeight: number;
  cols: number;
  rows: number;
}

/** The 1-based cell under page point (x, y), or null outside the grid. */
export function cellAt(x: number, y: number, g: ScreenGrid): { col: number; row: number } | null {
  const col = Math.floor((x - g.left) / g.cellWidth) + 1;
  const row = Math.floor((y - g.top) / g.cellHeight) + 1;
  if (!(col >= 1 && col <= g.cols && row >= 1 && row <= g.rows)) return null;
  return { col, row };
}

/** A DOM `MouseEvent.button` as a mouse command button. */
export function mouseButton(button: number): MouseEvent["button"] | null {
  return button === 0 ? "left" : button === 1 ? "middle" : button === 2 ? "right" : null;
}

/** Press then release at `cell` (a click or a tap), or nothing when reporting is off or off the grid. */
export function clickEvents(reporting: boolean, cell: { col: number; row: number } | null, button: MouseEvent["button"]): MouseEvent[] {
  if (!reporting || !cell) return [];
  return [
    { kind: "press", button, col: cell.col, row: cell.row },
    { kind: "release", button, col: cell.col, row: cell.row },
  ];
}

/**
 * Whole scroll steps in `acc + delta` pixels, one per `stepPx` (a row), keeping the remainder.
 * Positive is towards newer output: a wheel turned down, or a finger moving up.
 */
export function scrollSteps(acc: number, delta: number, stepPx: number): { kind: "wheel-up" | "wheel-down"; count: number; rest: number } {
  const total = acc + delta;
  const count = Math.floor(Math.abs(total) / stepPx);
  const sign = total < 0 ? -1 : 1;
  return { kind: sign < 0 ? "wheel-up" : "wheel-down", count, rest: total - sign * count * stepPx };
}

// ---------- screen font size ----------

/** localStorage key for the screen font choice: `"auto"` or a whole number of px. */
export const SCREEN_FONT_KEY = "csr.screenFont";
export const SCREEN_FIXED_MIN_PX = 6;
export const SCREEN_FIXED_MAX_PX = 24;

/** Automatic (fit the panel width) or a fixed size in px. */
export type ScreenFont = "auto" | number;

/** The stored choice; anything missing or invalid is automatic. */
export function parseScreenFont(text: string | null): ScreenFont {
  if (text === null) return "auto";
  let v: unknown = text;
  try {
    v = JSON.parse(text);
  } catch {
    // a bare word such as auto
  }
  if (typeof v === "number" && Number.isInteger(v) && v >= SCREEN_FIXED_MIN_PX && v <= SCREEN_FIXED_MAX_PX) return v;
  return "auto";
}

/** The choice after pressing a font button, given the size shown now. */
export function stepScreenFont(shown: number, button: "A−" | "A+" | "自動"): ScreenFont {
  if (button === "自動") return "auto";
  const next = Math.round(shown) + (button === "A+" ? 1 : -1);
  return Math.max(SCREEN_FIXED_MIN_PX, Math.min(SCREEN_FIXED_MAX_PX, next));
}

// ---------- reading view ----------

/** A stretch of text with one style; unset fields mean the default. */
export interface ReadRun {
  text: string;
  fg?: string;
  bg?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
}

/** One emulator line; `wrapped` marks a continuation of the line before it. */
export interface ReadLine {
  wrapped: boolean;
  runs: ReadRun[];
}

const STYLE_KEYS = ["fg", "bg", "bold", "italic", "underline"] as const;
const sameStyle = (a: ReadRun, b: ReadRun) => STYLE_KEYS.every((k) => a[k] === b[k]);

/**
 * Emulator lines as reading-view lines: continuations joined to the line before, trailing spaces
 * trimmed, empty end lines dropped, and neighbouring runs of the same style merged.
 */
export function readingLines(lines: readonly ReadLine[]): ReadLine[] {
  const out: ReadLine[] = [];
  for (const line of lines) {
    const prev = out.at(-1);
    if (line.wrapped && prev) prev.runs.push(...line.runs.map((r) => ({ ...r })));
    else out.push({ wrapped: false, runs: line.runs.map((r) => ({ ...r })) });
  }
  for (const line of out) {
    // Trim trailing spaces, dropping runs that become empty.
    while (line.runs.length > 0) {
      const last = line.runs.at(-1)!;
      last.text = last.text.replace(/ +$/, "");
      if (last.text !== "") break;
      line.runs.pop();
    }
    const merged: ReadRun[] = [];
    for (const r of line.runs) {
      if (r.text === "") continue;
      const m = merged.at(-1);
      if (m && sameStyle(m, r)) m.text += r.text;
      else merged.push(r);
    }
    line.runs = merged;
  }
  while (out.length > 0 && out.at(-1)!.runs.length === 0) out.pop();
  return out;
}

/** The 16 basic colours (xterm defaults). */
const BASIC = ["#000000", "#cd0000", "#00cd00", "#cdcd00", "#0000ee", "#cd00cd", "#00cdcd", "#e5e5e5", "#7f7f7f", "#ff0000", "#00ff00", "#ffff00", "#5c5cff", "#ff00ff", "#00ffff", "#ffffff"];
const CUBE = [0, 95, 135, 175, 215, 255];
const hex2 = (n: number) => n.toString(16).padStart(2, "0");

/** An xterm 256-colour palette index as `#rrggbb`. */
export function paletteColor(index: number): string {
  if (index < 16) return BASIC[Math.max(0, index)]!;
  if (index < 232) {
    const i = index - 16;
    return `#${hex2(CUBE[Math.floor(i / 36)]!)}${hex2(CUBE[Math.floor(i / 6) % 6]!)}${hex2(CUBE[i % 6]!)}`;
  }
  const g = 8 + (index - 232) * 10;
  return `#${hex2(g)}${hex2(g)}${hex2(g)}`;
}

// ---------- tall screen ----------

/** How close to the bottom (px) still counts as "at the bottom". */
const BOTTOM_SLACK_PX = 40;

/** The scroll area shows its last pixels (or everything fits). */
export function atBottom(el: { scrollTop: number; scrollHeight: number; clientHeight: number }): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_SLACK_PX;
}

/** Consecutive blank rows that separate a short conversation from the input box below it. */
export const FOLLOW_GAP_ROWS = 4;

/**
 * Where the screen area follows a tall screen ("Live screen while a session is open"): the 0-based
 * row to show as the last row in view, or null for the bottom. The anchor is the last non-blank row
 * above the lowest run of at least FOLLOW_GAP_ROWS blank rows; that run may be the trailing one below
 * the last non-blank row (a fresh session) or one above the bottom block (the input box drawn on the
 * last rows). It is used only when scrolling to the bottom would hide it.
 */
export function followedRow(rows: readonly string[], viewRows: number): number | null {
  if (viewRows <= 0 || viewRows >= rows.length) return null;
  const blank = (i: number) => rows[i]!.trim() === "";
  const anchorAbove = (row: number) => (row < 0 ? null : row < rows.length - viewRows ? row : null);
  let i = rows.length - 1;
  while (i >= 0 && blank(i)) i--; // the trailing blank run ends at the last non-blank row
  if (rows.length - 1 - i >= FOLLOW_GAP_ROWS) return anchorAbove(i);
  // Walk up through the bottom block and each blank run until a run is long enough.
  while (i >= 0) {
    while (i >= 0 && !blank(i)) i--;
    const runEnd = i;
    while (i >= 0 && blank(i)) i--;
    if (runEnd - i >= FOLLOW_GAP_ROWS) return anchorAbove(i);
  }
  return null;
}

/**
 * The screen area's scrollTop that shows `anchor` (from `followedRow`) as the last row in view, or
 * the bottom for null. `cellsTop` is where the emulator's cells start inside the area's content.
 * Without a usable cell or area height (hidden panel) it falls back to the bottom.
 */
export function followScrollTop(
  anchor: number | null,
  m: { cellsTop: number; cellHeight: number; clientHeight: number; scrollHeight: number },
): number {
  const bottom = Math.max(0, m.scrollHeight - m.clientHeight);
  if (anchor === null || m.cellHeight <= 0 || m.clientHeight <= 0) return bottom;
  return Math.min(bottom, Math.max(0, m.cellsTop + (anchor + 1) * m.cellHeight - m.clientHeight));
}

/** After a scroll of the screen area: still following when at the followed scrollTop or at the bottom. */
export function stillFollowing(el: { scrollTop: number; scrollHeight: number; clientHeight: number }, followedTop: number): boolean {
  return Math.abs(el.scrollTop - followedTop) < BOTTOM_SLACK_PX || atBottom(el);
}

/**
 * Split a vertical swipe (px, positive towards newer output) between the screen area, which moves
 * first within [0, maxScrollTop], and the emulator's scrollback, which gets the remainder.
 */
export function splitSwipe(delta: number, scrollTop: number, maxScrollTop: number): { area: number; scrollback: number } {
  const target = Math.max(0, Math.min(maxScrollTop, scrollTop + delta));
  const area = target - scrollTop;
  return { area: area || 0, scrollback: delta - area || 0 };
}
// ---------- mouse decisions ----------

type Cell = { col: number; row: number };

/** Mouse commands go out only while the program reports the mouse and the reading view is off. */
export function mouseAllowed(reporting: boolean, reading: boolean): boolean {
  return reporting && !reading;
}

/** `count` wheel steps of `kind` at `cell` (nothing off the grid). */
export function stepEvents(kind: "wheel-up" | "wheel-down", count: number, cell: Cell | null): MouseEvent[] {
  if (!cell) return [];
  return Array.from({ length: count }, () => ({ kind, button: "left" as const, col: cell.col, row: cell.row }));
}

/**
 * One wheel event: mouse commands while the program reports the mouse, otherwise a local scroll of
 * the scrollback (`local`), and nothing at all in the reading view.
 */
export function wheelInput(i: { reporting: boolean; reading: boolean; acc: number; deltaPx: number; cellHeight: number; cell: Cell | null }): { events: MouseEvent[]; local: boolean; rest: number } {
  if (i.reading) return { events: [], local: false, rest: 0 };
  if (!i.reporting) return { events: [], local: true, rest: 0 };
  const step = scrollSteps(i.acc, i.deltaPx, i.cellHeight);
  return { events: stepEvents(step.kind, step.count, i.cell), local: false, rest: step.rest };
}

/** Where a release goes: the cell under the pointer, or the last press's cell when off the grid. */
export function releaseCell(cell: Cell | null, pressed: Cell | null): Cell | null {
  return cell ?? pressed;
}

/** The stored form of a font choice (read back by `parseScreenFont`). */
export function serializeScreenFont(choice: ScreenFont): string {
  return JSON.stringify(choice);
}

// ---------- answer card ----------

export interface ChoiceOption {
  n: number;
  text: string;
  selected: boolean;
  freeText: boolean;
}

export interface Choices {
  numbered: boolean;
  question?: string;
  options: ChoiceOption[];
}

/** `❯ 1. Yes` or `  2. No`: optional cursor, a number 1–9, a dot, then text. */
const OPTION_ROW = /^\s*(❯\s*)?([1-9])\.\s+(\S.*)$/;
/** `❯ No, exit`: the cursor row of a menu without numbers. */
const CURSOR_ROW = /^(\s*❯\s+)(\S.*)$/;
const MULTI_SELECT = ["[ ]", "[x]", "[X]", "[✓]"];
const MAX_QUESTION_DISTANCE = 3;

const isBlank = (r: string) => r.trim() === "";
/** A row made only of box-drawing rules and spaces. */
const isRule = (r: string) => /^[\s─╌]*[─╌][\s─╌]*$/.test(r);
const isFreeText = (text: string) => text.replace(/^[1-9]\.\s+/, "").startsWith("Type something");

/** The nearest non-blank, non-rule row at most 3 rows above `first`, trimmed. */
function questionAbove(rows: readonly string[], first: number): string | undefined {
  for (let j = first - 1; j >= Math.max(0, first - MAX_QUESTION_DISTANCE); j--) {
    if (!isBlank(rows[j]) && !isRule(rows[j])) return rows[j].trim();
  }
  return undefined;
}

/**
 * The last numbered list on the screen (design: "Choice list recognition rules", rules 1–7):
 * null when none is found, "rejected" when one is found but must get no card (multi-select).
 */
function numberedChoices(rows: readonly string[]): Choices | "rejected" | null {
  let last = -1;
  for (let i = rows.length - 1; i >= 0 && last < 0; i--) if (OPTION_ROW.test(rows[i])) last = i;
  if (last < 0) return null;

  const found: { n: number; text: string; selected: boolean; row: number }[] = [];
  let expected = Number(OPTION_ROW.exec(rows[last])![2]);
  let blanks = 0;
  for (let j = last; j >= 0 && expected > 0; j--) {
    if (isBlank(rows[j])) {
      if (++blanks >= 2) break;
      continue;
    }
    blanks = 0;
    const m = OPTION_ROW.exec(rows[j]);
    if (!m) continue; // descriptions and rules between options
    if (Number(m[2]) !== expected) return null;
    found.unshift({ n: expected, text: `${m[2]}. ${m[3].trim()}`, selected: Boolean(m[1]), row: j });
    expected--;
  }
  if (expected !== 0 || found.length < 2) return null;
  if (found.filter((o) => o.selected).length !== 1) return null;
  if (found.some((o) => MULTI_SELECT.some((box) => o.text.slice(o.text.indexOf(" ") + 1).startsWith(box)))) return "rejected";
  return {
    numbered: true,
    question: questionAbove(rows, found[0].row),
    options: found.map(({ n, text, selected }) => ({ n, text, selected, freeText: isFreeText(text) })),
  };
}

/** A menu without numbers above an `Enter to confirm` footer (design rule 8). */
function unnumberedChoices(rows: readonly string[]): Choices | null {
  let footer = -1;
  for (let i = rows.length - 1; i >= 0 && footer < 0; i--) if (rows[i].includes("Enter to confirm")) footer = i;
  if (footer < 0) return null;
  let bottom = footer - 1;
  while (bottom >= 0 && isBlank(rows[bottom])) bottom--;
  if (bottom < 0 || footer - 1 - bottom > 2) return null;

  let top = bottom;
  while (top > 0 && !isBlank(rows[top - 1])) top--;
  const cursors = [];
  for (let j = top; j <= bottom; j++) if (CURSOR_ROW.test(rows[j])) cursors.push(j);
  if (cursors.length !== 1) return null;

  const cursor = cursors[0];
  const column = CURSOR_ROW.exec(rows[cursor])![1].length;
  const aligned = (j: number) => rows[j].length - rows[j].trimStart().length === column;
  let first = cursor;
  while (first > top && aligned(first - 1)) first--;
  let end = cursor;
  while (end < bottom && aligned(end + 1)) end++;
  if (end !== bottom) return null;
  const count = end - first + 1;
  if (count < 2 || count > 9) return null;

  const options: ChoiceOption[] = [];
  for (let j = first; j <= end; j++) {
    const text = j === cursor ? CURSOR_ROW.exec(rows[j])![2].trim() : rows[j].trim();
    options.push({ n: j - first + 1, text, selected: j === cursor, freeText: isFreeText(text) });
  }
  return { numbered: false, question: questionAbove(rows, first), options };
}

/**
 * The choice list at the bottom of the visible rows (trailing spaces removed), or null when the
 * rows hold none the answer card can answer ("Answer card for numbered choices").
 */
export function parseChoices(rows: readonly string[]): Choices | null {
  const numbered = numberedChoices(rows);
  if (numbered === "rejected") return null; // a multi-select list never falls back to the menu rule
  return numbered ?? unnumberedChoices(rows);
}

/**
 * The `key` values an answer sends, in order: the number key for a numbered list ("Answer an
 * option with its number key"); for a menu without numbers, `down` or `up` from the `❯` option to
 * option `n`, then `enter` ("Answer an unnumbered menu with arrow keys").
 */
export function answerKeys(c: Choices, n: number): string[] {
  if (c.numbered) return [String(n)];
  const at = c.options.find((o) => o.selected)?.n ?? 1;
  const step = n > at ? "down" : "up";
  return [...Array.from({ length: Math.abs(n - at) }, () => step), "enter"];
}
// ---------- reading view redraw ----------

/** A line's identity for redraws: its text and styles. */
export function lineKey(line: ReadLine): string {
  return JSON.stringify(line.runs);
}

/**
 * For each new line, the index of an identical old line whose DOM node can be kept, or -1. Old lines
 * are matched in place, or shifted up when the scrollback limit dropped lines from the top.
 */
export function reuseLines(prev: readonly string[], next: readonly string[]): number[] {
  let shift = 0;
  if (next.length > 0 && prev[0] !== next[0]) {
    const s = prev.indexOf(next[0]!);
    if (s > 0 && (next.length < 2 || prev[s + 1] === next[1] || s + 1 >= prev.length)) shift = s;
  }
  return next.map((key, i) => (prev[i + shift] === key ? i + shift : -1));
}

/** A tap that did not move clicks the tapped cell, only while mouse input goes to the program. */
export function tapEvents(t: { moved: boolean; reporting: boolean; reading: boolean; cell: { col: number; row: number } | null }): MouseEvent[] {
  if (t.moved) return [];
  return clickEvents(mouseAllowed(t.reporting, t.reading), t.cell, "left");
}

/**
 * Send `steps` one after another, each only after the previous result has `ok: true`; stop at the
 * first failure or once `current()` is false (another session was opened). Returns the last
 * result, or null when nothing was sent ("Answer an unnumbered menu with arrow keys").
 */
export async function sendSteps<T>(steps: readonly T[], send: (step: T) => Promise<ResultFrame>, current: () => boolean): Promise<ResultFrame | null> {
  let last: ResultFrame | null = null;
  for (const step of steps) {
    if (!current()) break;
    last = await send(step);
    if (!last.ok) break;
  }
  return last;
}

// ---------- copy from the screen ----------

/**
 * What the 複製 button copies: the selection when it holds more than whitespace, otherwise the
 * live screen's rows with empty rows at the end removed.
 */
export function copyText(selection: string, rows: readonly string[]): string {
  if (selection.trim() !== "") return selection;
  let end = rows.length;
  while (end > 0 && rows[end - 1]!.trim() === "") end--;
  return rows.slice(0, end).join("\n");
}

/**
 * A press that selects text instead of reaching the program while it reports the mouse: Shift,
 * and on a Mac also Option. `asOption` is set when the press must reach xterm.js again with Option
 * held, because xterm.js forces its selection on a Mac only for Option (Shift elsewhere).
 */
export function forcesSelection(e: { shiftKey: boolean; altKey: boolean }, mac: boolean): { select: boolean; asOption: boolean } {
  if (!mac) return { select: e.shiftKey, asOption: false };
  return { select: e.shiftKey || e.altKey, asOption: e.shiftKey && !e.altKey };
}
