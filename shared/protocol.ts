// Wire protocol shared by the relay hub (worker/), the host agent (agent/) and the dashboard.
// Written in erasable TypeScript only (no enums, namespaces or parameter properties) so that
// Node 26 can run it directly with type stripping.

/** Statuses that put a terminal in the dashboard's "Needs input" group (measured in task 1.1). */
export const NEEDS_INPUT_STATUSES: readonly string[] = ["blocked"];

export const ACTIONS = ["list", "read", "send", "key", "interrupt", "watch", "unwatch", "mouse", "create", "close", "issues"] as const;
export type Action = (typeof ACTIONS)[number];

/** Keys the dashboard offers and the host agent accepts. */
export const ALLOWED_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "enter", "esc", "up", "down", "tab", "end"] as const;
export type AllowedKey = (typeof ALLOWED_KEYS)[number];

export const LIMITS = {
  /** Maximum characters in a prompt sent with `send`. */
  maxTextChars: 4000,
  /** History lines requested from `hc read` above the visible screen. */
  readHistoryLines: 160,
  /** Maximum lines returned by `read`. */
  readMaxLines: 200,
  /** Maximum bytes returned by `read`. */
  readMaxBytes: 64 * 1024,
  /** Timeout for every `hc` invocation. */
  hcTimeoutMs: 10_000,
  /** Characters of `hc` stderr kept in an `hc_failed` result. */
  hcStderrChars: 500,
  /** How long the dashboard waits for a result before showing a timeout. */
  resultTimeoutMs: 15_000,
  /** How long a `watch` lasts without renewal. */
  watchLeaseMs: 30_000,
  /** How often the dashboard renews a `watch`. */
  watchRenewMs: 10_000,
  /** Most watch leases an agent holds at once. */
  maxWatches: 4,
  /** `create` is refused at or above this many live local Claude Code terminals (22 measured on the MacBook, 2026-12-03). */
  maxClaudeSessions: 40,
  /** Maximum characters in a session name given to `create`. */
  maxSessionNameChars: 64,
  /** How long the agent gathers a watch stream's output before sending one `term` frame. */
  termFlushMs: 50,
  /** Most decoded bytes of terminal output in one `term` frame. */
  termMaxBytes: 32 * 1024,
  /** Timeout for each git, gh or glab call made by `issues` or by `create` with an issue. */
  toolTimeoutMs: 12_000,
  /** Largest stdout accepted from one tool call. */
  toolMaxBytes: 1_048_576,
  /** Most issues returned by `issues`. */
  maxIssues: 100,
  /** How long the dashboard waits for an `issues` result (estimate: up to three sequential tool calls). */
  issuesResultTimeoutMs: 40_000,
  /** Largest issue number accepted by `create`. */
  maxIssueId: 999_999,
} as const;

export type ErrorCode =
  | "agent_offline"
  | "action_not_allowed"
  | "target_not_allowed"
  | "key_not_allowed"
  | "text_not_allowed"
  | "hc_failed"
  | "watch_limit"
  | "session_limit"
  | "mouse_not_allowed"
  | "issues_failed";

/** One herdr-core terminal as reported by a host agent (local terminals only). */
export interface Terminal {
  address: string;
  agent: string;
  cwd: string;
  state: string;
  status: string;
  turn: number;
  where?: string;
  name?: string;
  statusKind?: string;
  statusMsg?: string;
}

export const MOUSE_KINDS = ["press", "release", "wheel-up", "wheel-down"] as const;
export const MOUSE_BUTTONS = ["left", "middle", "right"] as const;

/** One mouse event over a watched screen; `col` and `row` count from 1. */
export interface MouseEvent {
  kind: (typeof MOUSE_KINDS)[number];
  button: (typeof MOUSE_BUTTONS)[number];
  col: number;
  row: number;
}

// Browser → hub, and hub → agent (with `origin` added by the hub).
export interface CmdFrame {
  type: "cmd";
  id: string;
  host: string;
  action: string;
  target?: string;
  text?: string;
  key?: string;
  mouse?: MouseEvent;
  /** Issue number for `create`: the new session starts by reading this issue. */
  issue?: number;
  origin?: string;
}

/** Board statuses in flow order; the last one is `done`. */
export interface IssueBoard {
  statuses: string[];
  /** Colour per non-done status. */
  colors: Record<string, string>;
  done: string;
}

export interface IssueItem {
  id: number;
  title: string;
  /** https:// URL of the issue page, or "" when the CLI gave none usable. */
  url: string;
  updatedAt: string;
  /** The first label that is a board status, else NO_STATUS. */
  status: string;
}

export type IssueProvider = "github" | "gitlab";

/** `data` of a successful `issues` result. */
export interface IssuesData {
  root: string;
  provider: IssueProvider;
  board: IssueBoard;
  issues: IssueItem[];
}

/** Status of an issue carrying no board label. */
export const NO_STATUS = "（無狀態）";

// Agent → hub → browser.
export interface ResultOk {
  type: "result";
  id: string;
  origin?: string;
  ok: true;
  data: unknown;
}
export interface ResultErr {
  type: "result";
  id: string;
  origin?: string;
  ok: false;
  error: ErrorCode;
  detail?: string;
}
export type ResultFrame = ResultOk | ResultErr;

// Agent → hub; the hub sets `host` before broadcasting to browsers.
export interface SnapshotFrame {
  type: "snapshot";
  host?: string;
  terminals: Terminal[];
  at: number;
}
export interface StatusFrame {
  type: "status";
  host?: string;
  terminal: Terminal;
  at: number;
}

// Agent → hub (with `origin`) → the one watching browser (with `host`, without `origin`).
export interface TermFrame {
  type: "term";
  origin?: string;
  host?: string;
  target: string;
  seq: number;
  /** Set on a lease's first frame: the page clears its screen and starts over. */
  reset?: true;
  cols: number;
  rows: number;
  /** Raw terminal output, base64. */
  data: string;
}

// Hub → browser.
export interface AgentFrame {
  type: "agent";
  host: string;
  online: boolean;
}

export type Frame = CmdFrame | ResultFrame | SnapshotFrame | StatusFrame | AgentFrame | TermFrame;

/** Parse a text frame; returns null for malformed JSON or a value without a string `type`. */
export function parseFrame(text: string): Frame | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const type = (value as { type?: unknown }).type;
  if (typeof type !== "string") return null;
  return value as Frame;
}

/** The name the dashboard shows for a terminal: Herdr's `where`, else `name`, else the last `cwd` segment. */
export function terminalLabel(t: Pick<Terminal, "where" | "name" | "cwd" | "address">): string {
  if (t.where) return t.where;
  if (t.name) return t.name;
  const segments = (t.cwd ?? "").split("/").filter(Boolean);
  return segments.at(-1) ?? t.address;
}

export function needsInput(t: Pick<Terminal, "status">): boolean {
  return NEEDS_INPUT_STATUSES.includes(t.status);
}
