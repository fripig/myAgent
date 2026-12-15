// The `issues` action and the issue part of `create`: the only programs besides `hc` the agent
// starts. Each runs as one argv array through a fixed login shell (for the owner's PATH and CLI
// auth, like `create`), with the program chosen here from git, gh and glab, never from a frame.

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { LIMITS, NO_STATUS, type IssueBoard, type IssueItem, type IssueProvider, type IssueScope, type IssuesData } from "../../shared/protocol.ts";
import { hcEnv } from "./hc.ts";

export const TOOL_PROGRAMS = ["git", "gh", "glab"] as const;
export type ToolProgram = (typeof TOOL_PROGRAMS)[number];

/** `exec "$@"` runs the program and arguments that follow `csr` ($0); none of them is ever part of the script. */
export const TOOL_SHELL = ["/bin/zsh", "-lc", 'exec "$@"', "csr"] as const;

/** The fixed program and arguments of every step (design "Tool calls through a fixed login-shell argv"). */
export const TOOL_STEPS = {
  root: ["git", ["rev-parse", "--show-toplevel"]],
  remote: ["git", ["remote", "get-url", "origin"]],
  /** `spectra`: the folder holding parked changes; absolute so a worktree's answer is usable. */
  commonDir: ["git", ["rev-parse", "--path-format=absolute", "--git-common-dir"]],
  github: ["gh", ["issue", "list", "--assignee", "@me", "--state", "open", "--limit", "100", "--json", "number,title,labels,url,updatedAt"]],
  gitlab: ["glab", ["issue", "list", "--assignee=@me", "--per-page", "100", "--output", "json"]],
  /** `scope: "all"`: the same lists without the assignee filter. */
  githubAll: ["gh", ["issue", "list", "--state", "open", "--limit", "100", "--json", "number,title,labels,url,updatedAt"]],
  gitlabAll: ["glab", ["issue", "list", "--per-page", "100", "--output", "json"]],
} as const satisfies Record<string, readonly [ToolProgram, readonly string[]]>;

export interface ToolOutput {
  stdout: string;
  stderr: string;
  /** Exit code; null when the process was killed. */
  code: number | null;
  timedOut: boolean;
  /** stdout went past the cap and the process was killed. */
  overflow: boolean;
}

/** Starts `argv` in `cwd`; never rejects. */
export type ProcessRunner = (argv: string[], cwd: string, timeoutMs: number, maxBytes: number) => Promise<ToolOutput>;

/** Runs one allowed program with fixed arguments in `cwd`. */
export type Tool = (program: ToolProgram, args: readonly string[], cwd: string) => Promise<ToolOutput>;

export function execProcessRunner(): ProcessRunner {
  return (argv, cwd, timeoutMs, maxBytes) =>
    new Promise((resolve) => {
      const [file, ...args] = argv;
      execFile(
        file!,
        args,
        { cwd, env: hcEnv(), timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: maxBytes, encoding: "utf8" },
        (err, stdout, stderr) => {
          const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
          const overflow = e?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
          const timedOut = Boolean(e?.killed) && !overflow;
          const code = e == null ? 0 : typeof e.code === "number" ? e.code : null;
          const extra = e && typeof e.code === "string" && !overflow ? `${e.code}: ${e.message}` : "";
          resolve({ stdout: stdout ?? "", stderr: (stderr ?? "") + extra, code, timedOut, overflow });
        },
      );
    });
}

export function createTool(run: ProcessRunner): Tool {
  return async (program, args, cwd) => {
    if (!(TOOL_PROGRAMS as readonly string[]).includes(program)) throw new Error(`program not allowed: ${String(program)}`);
    return run([...TOOL_SHELL, program, ...args], cwd, LIMITS.toolTimeoutMs, LIMITS.toolMaxBytes);
  };
}

// ---------- board ----------

/** Colours for non-done statuses without their own, by position (the gl-issues mod's palette). */
export const PALETTE = ["#4ade80", "#facc15", "#22d3ee", "#c084fc", "#60a5fa", "#fb923c", "#f472b6"] as const;

export const DEFAULT_STATUSES = ["進行中", "檢驗中", "測試站待檢驗", "正式站待檢驗", "已上線待檢驗", "可處理", "討論中", "已完成"] as const;

/** The last status is done: it gets no colour; the others keep their own or take PALETTE[i mod 7]. */
export function makeBoard(entries: { name: string; color?: string }[]): IssueBoard {
  const done = entries[entries.length - 1]?.name ?? "";
  const colors: Record<string, string> = {};
  entries
    .filter((e) => e.name !== done)
    .forEach((e, i) => {
      colors[e.name] = e.color ?? PALETTE[i % PALETTE.length]!;
    });
  return { statuses: entries.map((e) => e.name), colors, done };
}

export const DEFAULT_BOARD: IssueBoard = makeBoard(DEFAULT_STATUSES.map((name) => ({ name })));

const HEADING = /^#{1,6}\s/;
const BOARD_HEADING = /^#{1,6}\s*issue\s*狀態\s*$/i;
const BOARD_ITEM = /^\s*[-*+]\s+(.+?)(?:\s+(#[0-9a-f]{3}(?:[0-9a-f]{3})?))?\s*$/i;

/** The list under the first `Issue 狀態` heading, up to the next heading; undefined when it has no items. */
export function parseBoard(markdown: string): IssueBoard | undefined {
  const lines = markdown.split("\n");
  const start = lines.findIndex((l) => BOARD_HEADING.test(l.trim()));
  if (start < 0) return undefined;
  const entries: { name: string; color?: string }[] = [];
  for (const line of lines.slice(start + 1)) {
    if (HEADING.test(line.trim())) break;
    const m = BOARD_ITEM.exec(line);
    if (m?.[1]) entries.push(m[2] ? { name: m[1], color: m[2] } : { name: m[1] });
  }
  return entries.length > 0 ? makeBoard(entries) : undefined;
}

export type FileReader = (path: string) => Promise<string>;

export const readUtf8: FileReader = (path) => readFile(path, "utf8");

/** Board from `<root>/CLAUDE.md`, else `<root>/.claude/CLAUDE.md`, else the default. */
export async function loadBoard(root: string, read: FileReader = readUtf8): Promise<IssueBoard> {
  for (const path of [join(root, "CLAUDE.md"), join(root, ".claude", "CLAUDE.md")]) {
    let text: string;
    try {
      text = await read(path);
    } catch {
      continue;
    }
    const board = parseBoard(text);
    if (board) return board;
  }
  return DEFAULT_BOARD;
}

// ---------- listing ----------

/** Becomes `error: "issues_failed"` with `detail`. */
export class IssuesFailure extends Error {
  readonly detail: string;
  constructor(detail: string) {
    super(`issues failed: ${detail}`);
    this.detail = detail.slice(0, LIMITS.hcStderrChars);
  }
}

/** origin on github.com uses gh; anything else, self-hosted GitLab included, uses glab. */
export function detectProvider(remoteUrl: string): IssueProvider {
  return /github\.com[:/]/i.test(remoteUrl) ? "github" : "gitlab";
}

/** Provider of the repository `dir` is in; GitLab when origin cannot be read, as the gl-issues mod does. */
export async function providerOf(dir: string, tool: Tool): Promise<IssueProvider> {
  try {
    const out = await tool(...TOOL_STEPS.remote, dir);
    return out.code === 0 ? detectProvider(out.stdout.trim()) : "gitlab";
  } catch {
    return "gitlab";
  }
}

/** `create`'s `issue`: an integer from 1 to LIMITS.maxIssueId. */
export function isAllowedIssue(issue: unknown): issue is number {
  return typeof issue === "number" && Number.isInteger(issue) && issue >= 1 && issue <= LIMITS.maxIssueId;
}

/** The fixed first message of a session started for an issue: read it with the CLI, summarise, stop. */
export function issuePrompt(provider: IssueProvider, issue: number): string {
  const view = provider === "github" ? `gh issue view ${issue} --json title,body,labels,comments` : `glab issue view ${issue} --comments`;
  return `請先用 \`${view}\` 讀取 issue #${issue} 的內容與留言，摘要需求、驗收條件與待釐清的地方。摘要完先停下來等我指示，不要開始改程式碼。`;
}

function toolFailure(program: string, out: ToolOutput): IssuesFailure {
  if (out.timedOut) return new IssuesFailure(`${program} timed out after ${LIMITS.toolTimeoutMs} ms`);
  if (out.overflow) return new IssuesFailure(`${program} output exceeded ${LIMITS.toolMaxBytes} bytes`);
  const line = out.stderr.split("\n").find((l) => l.trim() !== "");
  return new IssuesFailure(line?.trim() || `${program} exit ${out.code}`);
}

// C0 and C1 control characters and DEL: a title is one line of plain text.
const CONTROL = /[\u0000-\u001F\u007F-\u009F]/g;

const str = (v: unknown): string => (typeof v === "string" ? v : "");

function toItem(raw: unknown, provider: IssueProvider, board: IssueBoard): IssueItem | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const id = provider === "github" ? r.number : r.iid;
  if (typeof id !== "number" || !Number.isInteger(id) || id < 1) return undefined;
  const labels = Array.isArray(r.labels)
    ? r.labels.map((l) => (provider === "github" ? str((l as { name?: unknown } | null)?.name) : str(l)))
    : [];
  const url = str(provider === "github" ? r.url : r.web_url);
  const names = labels
    .map((l) => [...l.replace(CONTROL, "")].slice(0, LIMITS.maxIssueLabelChars).join(""))
    .filter((l) => l !== "")
    .slice(0, LIMITS.maxIssueLabels);
  return {
    id,
    title: str(r.title).replace(CONTROL, ""),
    url: url.startsWith("https://") ? url : "",
    updatedAt: str(provider === "github" ? r.updatedAt : r.updated_at),
    status: labels.find((l) => board.statuses.includes(l)) ?? NO_STATUS,
    labels: names,
  };
}

/** The `issues` action for a session directory: root, provider, board and the open issues (assigned to the owner, or all). */
export async function listIssues(dir: string, tool: Tool, read: FileReader = readUtf8, scope: IssueScope = "mine"): Promise<IssuesData> {
  const top = await tool(...TOOL_STEPS.root, dir);
  const root = top.stdout.trim();
  if (top.code !== 0 || root === "") throw new IssuesFailure("not a git repository");
  const provider = await providerOf(root, tool);
  const [program, args] = TOOL_STEPS[scope === "all" ? (provider === "github" ? "githubAll" : "gitlabAll") : provider];
  const out = await tool(program, args, root);
  if (out.code !== 0 || out.timedOut || out.overflow) throw toolFailure(program, out);
  let raws: unknown;
  try {
    raws = JSON.parse(out.stdout);
  } catch {
    raws = undefined;
  }
  if (!Array.isArray(raws)) throw new IssuesFailure(`${program} printed no issue list`);
  const board = await loadBoard(root, read);
  const issues = raws.flatMap((r) => toItem(r, provider, board) ?? []).slice(0, LIMITS.maxIssues);
  return { root, provider, scope, board, issues };
}
