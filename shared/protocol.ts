// Wire protocol shared by the relay hub (worker/), the host agent (agent/) and the dashboard.
// Written in erasable TypeScript only (no enums, namespaces or parameter properties) so that
// Node 26 can run it directly with type stripping.

/** Statuses that put a terminal in the dashboard's "Needs input" group (measured in task 1.1). */
export const NEEDS_INPUT_STATUSES: readonly string[] = ["blocked"];

export const ACTIONS = ["list", "read", "send", "key", "interrupt", "watch", "unwatch", "mouse", "create", "close", "issues", "spectra", "spectra-doc", "post-report", "skills"] as const;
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
  /** Maximum characters in a directory given to `create` as `cwd`. */
  maxCwdChars: 1024,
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
  /** Most labels kept per issue, and most characters per label. */
  maxIssueLabels: 20,
  maxIssueLabelChars: 50,
  /** How long the dashboard waits for an `issues` result (estimate: up to three sequential tool calls). */
  issuesResultTimeoutMs: 40_000,
  /** Largest issue number accepted by `create`. */
  maxIssueId: 999_999,
  /** How long the dashboard waits for a `spectra` or `spectra-doc` result (estimate: two git calls and a filesystem scan). */
  spectraResultTimeoutMs: 20_000,
  /** Most changes returned by `spectra`, across all groups (archived dropped first). */
  maxSpectraChanges: 1000,
  /** Most document paths returned per change. */
  maxSpectraDocs: 100,
  /** Largest document returned by `spectra-doc`. */
  spectraDocMaxBytes: 262_144,
  /** Longest document reference accepted by `spectra-doc`. */
  spectraDocRefMaxChars: 512,
  /** How long a terminal stays `blocked` before the hub sends a push (estimate of answer time at the desk; revisit after use). */
  pushDelayMs: 30_000,
  /** Most push subscriptions the hub stores (estimate: a handful of devices per owner). */
  maxPushSubscriptions: 20,
  /** Longest push endpoint URL accepted (estimate: Apple and Google endpoints are well under 300 characters). */
  pushEndpointMaxChars: 1024,
  /** How long a push service keeps an undelivered push (estimate: an hour-old "needs input" is still useful). */
  pushTtlSeconds: 3600,
  /** Longest Claude Code recap kept on a terminal (measured: 588 recaps were at most 286 characters, 2026-12-09). */
  maxRecapChars: 400,
  /** Longest Claude Code session name kept on a terminal (estimate: 5× the longest of 18 session files measured 2026-12-16, 40 characters). */
  maxClaudeSessionNameChars: 200,
  /** Longest `summary` kept in a session report (estimate: a few sentences; revisit after use). */
  maxReportSummaryChars: 600,
  /** Longest other string kept in a session report (commit title, command, result, blocker, question). */
  maxReportStringChars: 200,
  /** Longest decision option kept in a session report (a button label). */
  maxReportOptionChars: 80,
  /** Longest comment URL kept in a session report. */
  maxReportUrlChars: 500,
  /** Most commits kept in a session report. */
  maxReportCommits: 20,
  /** Most verification entries kept in a session report. */
  maxReportVerification: 10,
  /** Most blockers kept in a session report. */
  maxReportBlockers: 10,
  /** Most decisions kept in a session report. */
  maxReportDecisions: 5,
  /** Fewest and most options of one decision. */
  minReportOptions: 2,
  maxReportOptions: 4,
  /** Most posted report ids the host agent remembers. */
  maxPostedReports: 500,
  /** Most answered report ids one browser remembers. */
  maxAnsweredReports: 200,
  /** Most entries returned by `skills`. */
  maxSkills: 500,
  /** Longest skill description or argument hint returned by `skills`. */
  skillDescriptionMaxChars: 300,
  /** Bytes read from the head of each SKILL.md or command file for its front matter. */
  skillHeadBytes: 16_384,
  /** How long the dashboard waits for a `skills` result (measured: 28 ms cold for 64 entries on the MacBook, 2026-12-15; the rest is margin for hc get and the relay). */
  skillsResultTimeoutMs: 15_000,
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
  | "issues_failed"
  | "spectra_failed"
  | "skills_failed"
  | "launcher_not_allowed"
  | "cwd_not_allowed"
  | "report_changed"
  | "no_issue"
  | "post_failed";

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
  /** Launcher id of a terminal tagged `csr.launcher=<id>` by `create` (non-Claude CLIs). */
  launcher?: string;
  /** Latest Claude Code recap (`away_summary` transcript entry) of the session in this terminal, cleaned and cut to `LIMITS.maxRecapChars`. */
  recap?: string;
  /** When Claude Code wrote `recap`, epoch milliseconds. */
  recapAt?: number;
  /** Latest `csr-report` block Claude wrote in this session, checked and bounded. Only on `claude-code` terminals. */
  report?: SessionReport;
  /** Epoch milliseconds of the latest `csr-report` block when it failed the format check (then no `report`). */
  reportInvalid?: number;
  /** Claude Code's own working directory (what `create` beside it uses); `cwd` is the terminal's. Only on `claude-code` terminals. */
  dir?: string;
  /** Claude Code's own session name (`claude -n`, `/rename`, or its own title), cleaned and cut to `LIMITS.maxClaudeSessionNameChars`. Only on `claude-code` terminals. */
  sessionName?: string;
}

export const REPORT_POSTS = ["posted", "review", "none"] as const;
export type ReportPost = (typeof REPORT_POSTS)[number];

/** A session report (session-report "Report block convention") as read by the host agent. */
export interface SessionReport {
  /** `uuid` of the transcript line holding the block. */
  id: string;
  /** `timestamp` of that line, epoch milliseconds. */
  at: number;
  issue: number | null;
  summary: string;
  commits: { sha: string; title: string }[];
  verification: { command: string; result: string }[];
  blockers: string[];
  decisions: { question: string; options: string[] }[];
  post: ReportPost;
  /** The comment URL Claude gave with `post: "posted"`. */
  url?: string;
  /** Where the report is on the issue: `url` when Claude posted it, or what the agent recorded when it did. */
  postedUrl?: string;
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
  /** Launcher id for `create`; the host maps it to a program from its own config. */
  launcher?: string;
  /** Directory for `create` without a `target`; the host agent checks it is a directory under its home. */
  cwd?: string;
  /** `issues`: `"all"` lists every open issue instead of the owner's assigned ones; the hub forwards no other value. */
  scope?: string;
  origin?: string;
}

// Browser → hub: Web Push subscription management over the dashboard socket.
export interface PushSubscriptionJson {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}
export interface PushSubscribeFrame {
  type: "push-subscribe";
  subscription: PushSubscriptionJson;
}
export interface PushUnsubscribeFrame {
  type: "push-unsubscribe";
  endpoint: string;
}
export interface PushTestFrame {
  type: "push-test";
  endpoint: string;
}

// Hub → browser.
/** Sent at the end of the greeting, only when the hub has complete VAPID configuration. */
export interface PushConfigFrame {
  type: "push-config";
  publicKey: string;
}
export type PushError = "invalid_subscription" | "subscription_limit" | "push_failed";
export interface PushStateFrame {
  type: "push-state";
  endpoint: string;
  subscribed: boolean;
  error?: PushError;
}

/** The decrypted body of every push; never carries `statusMsg`, `cwd` or screen text. */
export interface PushPayload {
  host: string;
  address: string;
  label: string;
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
  /** Label names in the CLI's order: control characters removed, empty ones dropped, each cut to 50 characters, at most 20. */
  labels: string[];
}

/** Which issues an `issues` reply lists: the owner's assigned ones, or every open issue. */
export type IssueScope = "mine" | "all";

export type IssueProvider = "github" | "gitlab";

/** `data` of a successful `issues` result. */
export interface IssuesData {
  root: string;
  provider: IssueProvider;
  scope: IssueScope;
  board: IssueBoard;
  issues: IssueItem[];
}

export const SPECTRA_GROUPS = ["active", "parked", "archived"] as const;
export type SpectraGroup = (typeof SPECTRA_GROUPS)[number];

/** Checked and total task checkboxes in a change's tasks.md. */
export interface SpectraProgress {
  complete: number;
  total: number;
}

export interface SpectraChange {
  name: string;
  /** null when tasks.md is missing or has no checkbox. */
  progress: SpectraProgress | null;
  /** `created_by` of .openspec.yaml without the address. */
  proposer: string | null;
  /** YYYY-MM-DD from `created` of .openspec.yaml. */
  createdAt: string | null;
  /** Newest Markdown modification time in ms. */
  modifiedAt: number | null;
  /** Markdown paths relative to the change folder: proposal, design, tasks, specs/…, the rest. */
  docs: string[];
}

export type SpectraWarning = "notString" | "empty" | "outside";

/** Where a skill or slash command listed by `skills` was found. */
export type SkillSource = "project" | "personal" | "plugin";

/** One skill or slash command a session's Claude Code can invoke, as listed by `skills`. */
export interface SkillEntry {
  name: string;
  description: string | null;
  argumentHint: string | null;
  source: SkillSource;
  kind: "skill" | "command";
}

/** `data` of a successful `skills` result. */
export interface SkillsData {
  dir: string;
  skills: SkillEntry[];
  truncated: boolean;
}

/** `data` of a successful `spectra` result. */
export interface SpectraData {
  root: string;
  /** Spec directory relative to root. */
  specDir: string;
  warning?: SpectraWarning;
  truncated: boolean;
  active: SpectraChange[];
  parked: SpectraChange[];
  archived: SpectraChange[];
}

/** `data` of a successful `spectra-doc` result. */
export interface SpectraDoc {
  /** The `<group>/<change>/<file>` reference that was read. */
  ref: string;
  text: string;
  modifiedAt: number;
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
/** A launch option the host offers for `create` (its argv stays on the host). */
export interface LauncherInfo {
  id: string;
  label: string;
  /** Present (false) only on a Claude launcher whose config folder lacks the csr-report skill. */
  reportSkill?: false;
}

export interface SnapshotFrame {
  type: "snapshot";
  host?: string;
  terminals: Terminal[];
  at: number;
  /** The host's launch options, in config order. */
  launchers?: LauncherInfo[];
  /** Id of the option `create` uses when none is given. */
  defaultLauncher?: string;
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

export type Frame =
  | CmdFrame
  | ResultFrame
  | SnapshotFrame
  | StatusFrame
  | AgentFrame
  | TermFrame
  | PushSubscribeFrame
  | PushUnsubscribeFrame
  | PushTestFrame
  | PushConfigFrame
  | PushStateFrame;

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
