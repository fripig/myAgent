// Dashboard state, kept free of the DOM so it can be tested with `node --test`.

import { needsInput, terminalLabel, type Frame, type ResultFrame, type MouseEvent, type TermFrame, type Terminal } from "../../../shared/protocol.ts";

export interface HostState {
  online: boolean;
  terminals: Map<string, Terminal>;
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
    h = { online: false, terminals: new Map() };
    m.hosts.set(host, h);
  }
  return h;
}

/** Fold one frame from the hub into the model. Results are handled by the caller. */
export function applyFrame(m: Model, f: Frame): void {
  if (f.type === "snapshot" && typeof f.host === "string" && Array.isArray(f.terminals)) {
    const h = hostState(m, f.host);
    h.terminals = new Map(f.terminals.map((t) => [t.address, t]));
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
  online: boolean;
  cwd: string;
  turn: number;
  workspace: string;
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
  return q === "" || [r.label, r.cwd, r.address, r.host].some((f) => f.toLowerCase().includes(q));
}

function rowOrder(by: SortBy): (a: Row, b: Row) => number {
  if (by === "status") return (a, b) => statusRank(a.status) - statusRank(b.status) || byLabel(a, b);
  if (by === "turn") return (a, b) => b.turn - a.turn || byLabel(a, b);
  return byLabel;
}

/** Every listed Claude Code terminal as a row, unfiltered. */
function allRows(m: Model): Row[] {
  const rows: Row[] = [];
  for (const [host, h] of m.hosts) {
    for (const t of h.terminals.values()) {
      if (t.agent !== "claude-code") continue;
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
const COLLAPSE_KEY = /^(host|workspace|status):.+/s;

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** Stored choices, each field falling back to its default when missing or invalid. */
export function parsePrefs(text: string | null): ListPrefs {
  const { query: _query, ...defaults } = DEFAULT_OPTIONS;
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

/** The choices to store, without the search text. */
export function serializePrefs(o: ListOptions): string {
  return JSON.stringify({ v: 1, groupBy: o.groupBy, sortBy: o.sortBy, statuses: o.statuses, hosts: o.hosts, hideIdle: o.hideIdle, collapsed: o.collapsed });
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

/** The feedback line for a finished `key`, `send` or `interrupt` action. */
export function actionFeedback(action: "key" | "send" | "interrupt", key: string | undefined, r: ResultFrame): Feedback {
  if (!r.ok) return { kind: "error", text: r.detail ? `${r.error}: ${r.detail}` : r.error };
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
export const SCREEN_FONT_PX = 12;
export const SCREEN_MIN_FONT_PX = 6;

/** Font size that fits `cols` columns into `widthPx`, between the minimum and the preferred size. */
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
