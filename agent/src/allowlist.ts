// The only way a command from the hub reaches herdr-core. Enforced here, on the host, so that a
// compromised Worker or dashboard still cannot get past it.

import { realpathSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { ACTIONS, ALLOWED_KEYS, LIMITS, type CmdFrame, type ErrorCode, type MouseEvent, type ResultFrame } from "../../shared/protocol.ts";
import { HcFailure, type Hc, type HcTerminalRecord } from "./hc.ts";
import { isLocal, toTerminal } from "./terminals.ts";
import type { TermWatcher } from "./watch.ts";
import { listSpectra, readSpectraDoc, SpectraFailure } from "./spectra.ts";
import { IssuesFailure, isAllowedIssue, issuePrompt, listIssues, providerOf, type FileReader, type Tool } from "./issues.ts";
import { parseLaunchers, taggedIds, type Launcher, type LauncherSet } from "./launchers.ts";
import { postReport, type ReportDeps } from "./post.ts";
import { listSkills } from "./skills.ts";

/** What `issues`, `spectra` and `spectra-doc` need: the git/gh/glab runner and, for tests, a file reader for CLAUDE.md. */
export interface IssueDeps {
  tool: Tool;
  read?: FileReader;
}

/** A local herdr-core address such as `t4x`; remote (`macmini/t1`) and anything else is refused. */
export const TARGET_PATTERN = /^t[0-9a-z]+$/;

// C0 controls except tab (U+0009) and newline (U+000A), DEL, and C1 controls.
const FORBIDDEN_CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/;

export function isAllowedKey(key: unknown): key is string {
  return typeof key === "string" && (ALLOWED_KEYS as readonly string[]).includes(key);
}

export function isAllowedText(text: unknown): text is string {
  if (typeof text !== "string") return false;
  const chars = [...text].length;
  return chars >= 1 && chars <= LIMITS.maxTextChars && !FORBIDDEN_CONTROL.test(text);
}

// Every control character, tab and newline included: a session name is one line.
const NAME_FORBIDDEN = /[\u0000-\u001F\u007F-\u009F]/;

export function isAllowedSessionName(text: unknown): text is string {
  if (typeof text !== "string") return false;
  const chars = [...text].length;
  return chars >= 1 && chars <= LIMITS.maxSessionNameChars && !NAME_FORBIDDEN.test(text);
}

/** The directory Claude runs in: its own `foreground.cwd` when the foreground program is claude, else the terminal's. */
export function siblingDir(rec: HcTerminalRecord): string | undefined {
  const fg = rec.foreground as { argv?: unknown; cwd?: unknown } | undefined;
  const argv0 = Array.isArray(fg?.argv) && typeof fg.argv[0] === "string" ? fg.argv[0] : "";
  if (/(^|\/)claude$/.test(argv0) && typeof fg?.cwd === "string" && fg.cwd !== "") return fg.cwd;
  return typeof rec.cwd === "string" && rec.cwd !== "" ? rec.cwd : undefined;
}

/** Resolves a browser-supplied `create` directory; injected so tests need no real home. */
export interface DirCheck {
  /** The agent user's home directory, symlinks resolved. */
  home: string;
  /** The real path of `path` when it names an existing directory, else undefined. */
  realDir(path: string): Promise<string | undefined>;
}

/** The real filesystem under `home` (resolved once here). */
export function nodeDirs(home: string): DirCheck {
  let resolvedHome: string;
  try {
    resolvedHome = realpathSync(home);
  } catch {
    resolvedHome = home;
  }
  return {
    home: resolvedHome,
    realDir: async (path) => {
      try {
        const real = await realpath(path);
        return (await stat(real)).isDirectory() ? real : undefined;
      } catch {
        return undefined;
      }
    },
  };
}

/**
 * The directory a `create` with `cwd` runs in: an absolute, control-free path of at most
 * `LIMITS.maxCwdChars` characters whose real path is a directory at or under home. Undefined means `cwd_not_allowed`.
 */
export async function allowedCwd(cwd: unknown, dirs: DirCheck | undefined): Promise<string | undefined> {
  if (!dirs || typeof cwd !== "string" || !cwd.startsWith("/") || NAME_FORBIDDEN.test(cwd)) return undefined;
  if ([...cwd].length > LIMITS.maxCwdChars) return undefined;
  const real = await dirs.realDir(cwd);
  if (real === undefined) return undefined;
  return real === dirs.home || real.startsWith(`${dirs.home}/`) ? real : undefined;
}

const BUILTIN_LAUNCHERS = parseLaunchers({});

/**
 * Live local terminals tagged `csr.launcher=<id>` for a configured non-Claude launcher, by address.
 * Runs one `hc ls --label` per tagged launcher, and none for a Claude-only config.
 */
export async function taggedTerminals(hc: Hc, launchers: LauncherSet): Promise<Map<string, string>> {
  const ids = taggedIds(launchers);
  // The queries are independent: run them together, then merge in config order.
  const lists = await Promise.all(ids.map((id) => hc.lsTagged(id)));
  const out = new Map<string, string>();
  ids.forEach((id, i) => {
    for (const r of lists[i]!) {
      if (typeof r.address === "string" && isLocal(r.address) && r.state === "live" && !out.has(r.address)) out.set(r.address, id);
    }
  });
  return out;
}

/**
 * The launcher a `create` runs: the named one, else the default — or, for an issue, the built-in
 * Claude Code, since only Claude takes the issue prompt. Undefined means `launcher_not_allowed`.
 */
export function resolveLauncher(set: LauncherSet, id: unknown, withIssue: boolean): Launcher | undefined {
  if (id === undefined) {
    if (withIssue) return BUILTIN_LAUNCHERS.launchers[0];
    return set.launchers.find((l) => l.id === set.defaultLauncher);
  }
  if (typeof id !== "string") return undefined;
  const found = set.launchers.find((l) => l.id === id);
  if (!found || (withIssue && !found.claude)) return undefined;
  return found;
}

function fail(cmd: CmdFrame, error: ErrorCode, detail?: string): ResultFrame {
  const r: ResultFrame = { type: "result", id: cmd.id, ok: false, error };
  if (cmd.origin !== undefined) r.origin = cmd.origin;
  if (detail !== undefined) r.detail = detail;
  return r;
}

function ok(cmd: CmdFrame, data: unknown): ResultFrame {
  const r: ResultFrame = { type: "result", id: cmd.id, ok: true, data };
  if (cmd.origin !== undefined) r.origin = cmd.origin;
  return r;
}

/** The name, issue and launcher checks every `create` makes first; a result frame is the refusal. */
function createChecks(cmd: CmdFrame, issues: IssueDeps | undefined, launchers: LauncherSet): { launcher: Launcher } | ResultFrame {
  if (cmd.text !== undefined && !isAllowedSessionName(cmd.text)) return fail(cmd, "text_not_allowed");
  if (cmd.issue !== undefined && !isAllowedIssue(cmd.issue)) return fail(cmd, "text_not_allowed");
  if (cmd.issue !== undefined && !issues) return fail(cmd, "action_not_allowed");
  const launcher = resolveLauncher(launchers, cmd.launcher, cmd.issue !== undefined);
  if (!launcher) return fail(cmd, "launcher_not_allowed");
  return { launcher };
}

/** Live local terminals that count against the cap: Claude Code ones plus those a tagged launcher started. */
async function liveSessions(hc: Hc, all: HcTerminalRecord[], launchers: LauncherSet, tags?: Map<string, string>): Promise<number> {
  const claudes = all.filter((r) => typeof r.address === "string" && isLocal(r.address) && r.agent === "claude-code" && r.state === "live");
  const tagged = tags ?? (await taggedTerminals(hc, launchers));
  return claudes.length + [...tagged.keys()].filter((a) => !claudes.some((r) => r.address === a)).length;
}

/** Run `hc run` in `dir`, with the issue prompt built from that directory's provider when an issue was given. */
async function startSession(cmd: CmdFrame, hc: Hc, dir: string, space: string | undefined, issues: IssueDeps | undefined, launcher: Launcher) {
  const prompt = cmd.issue === undefined ? undefined : issuePrompt(await providerOf(dir, issues!.tool), cmd.issue);
  return hc.create(dir, cmd.text, space, prompt, launcher);
}

/** Run one command. Returns null for a frame too malformed to answer (no string `id`). */
export async function handleCmd(
  cmd: CmdFrame,
  hc: Hc,
  watcher?: TermWatcher,
  issues?: IssueDeps,
  launchers: LauncherSet = BUILTIN_LAUNCHERS,
  dirs?: DirCheck,
  reports?: ReportDeps,
): Promise<ResultFrame | null> {
  if (typeof cmd.id !== "string") return null;
  if (!(ACTIONS as readonly string[]).includes(cmd.action)) return fail(cmd, "action_not_allowed");
  if ((cmd.action === "watch" || cmd.action === "unwatch" || cmd.action === "mouse") && !watcher) return fail(cmd, "action_not_allowed");
  if ((cmd.action === "issues" || cmd.action === "spectra" || cmd.action === "spectra-doc") && !issues) return fail(cmd, "action_not_allowed");
  if (cmd.action === "post-report" && (!issues || !reports)) return fail(cmd, "action_not_allowed");

  try {
    if (cmd.action === "list") {
      const terminals = (await hc.ls()).filter((r) => typeof r.address === "string" && isLocal(r.address)).map(toTerminal);
      return ok(cmd, terminals);
    }

    // A `create` naming a directory instead of a sibling: no target to check, the directory is checked instead.
    if (cmd.action === "create" && cmd.cwd !== undefined) {
      const checked = createChecks(cmd, issues, launchers);
      if ("type" in checked) return checked;
      if (cmd.target !== undefined) return fail(cmd, "cwd_not_allowed", "target and cwd together");
      const dir = await allowedCwd(cmd.cwd, dirs);
      if (!dir) return fail(cmd, "cwd_not_allowed");
      const all = await hc.ls();
      if ((await liveSessions(hc, all, launchers)) >= LIMITS.maxClaudeSessions) return fail(cmd, "session_limit");
      return ok(cmd, await startSession(cmd, hc, dir, undefined, issues, checked.launcher));
    }

    // Every other action acts on one target.
    const target = cmd.target;
    if (typeof target !== "string" || !TARGET_PATTERN.test(target)) return fail(cmd, "target_not_allowed");
    if (cmd.action === "key" && !isAllowedKey(cmd.key)) return fail(cmd, "key_not_allowed");
    if (cmd.action === "send" && !isAllowedText(cmd.text)) return fail(cmd, "text_not_allowed");
    // Mouse input goes only into the caller's own watch stream, which was target-checked by `watch`.
    if (cmd.action === "mouse") {
      if (watcher!.mouse(cmd.origin ?? "", target, cmd.mouse as MouseEvent) !== "ok") return fail(cmd, "mouse_not_allowed");
      return ok(cmd, {});
    }
    // Ending a lease needs no live target: the terminal may already be gone.
    if (cmd.action === "unwatch") {
      watcher!.unwatch(cmd.origin ?? "", target);
      return ok(cmd, {});
    }

    // Re-resolve the target now; never trust the dashboard's copy of the list.
    const all = await hc.ls();
    const record = all.find((r) => r.address === target);
    if (!record || record.state !== "live") return fail(cmd, "target_not_allowed");
    // A Claude Code terminal, or one a configured non-Claude launcher tagged when it started it.
    // Fetched once per command, and only when something needs it (Claude-only configs never do).
    let tags: Map<string, string> | undefined;
    const tagged = async () => (tags ??= await taggedTerminals(hc, launchers));
    if (record.agent !== "claude-code" && !(await tagged()).has(target)) return fail(cmd, "target_not_allowed");

    switch (cmd.action) {
      case "read":
        return ok(cmd, await hc.read(target));
      case "send":
        return ok(cmd, await hc.send(target, cmd.text as string));
      case "key":
        return ok(cmd, await hc.keys(target, cmd.key as string));
      case "interrupt":
        return ok(cmd, await hc.interrupt(target));
      case "create": {
        const checked = createChecks(cmd, issues, launchers);
        if ("type" in checked) return checked;
        if ((await liveSessions(hc, all, launchers, await tagged())) >= LIMITS.maxClaudeSessions) return fail(cmd, "session_limit");
        const sibling = await hc.get(target);
        const dir = siblingDir(sibling);
        if (!dir) return fail(cmd, "hc_failed", "no working directory for target");
        const labels = sibling.labels as Record<string, unknown> | undefined;
        const space = typeof labels?.["herdr.space"] === "string" && labels["herdr.space"] !== "" ? (labels["herdr.space"] as string) : undefined;
        return ok(cmd, await startSession(cmd, hc, dir, space, issues, checked.launcher));
      }
      case "close":
        await hc.close(target);
        return ok(cmd, { closed: target });
      case "watch":
        if ((await watcher!.watch(cmd.origin ?? "", target)) === "watch_limit") return fail(cmd, "watch_limit");
        return ok(cmd, { leaseMs: LIMITS.watchLeaseMs });
      case "issues": {
        const dir = siblingDir(await hc.get(target));
        if (!dir) return fail(cmd, "issues_failed", "no working directory for target");
        return ok(cmd, await listIssues(dir, issues!.tool, issues!.read, cmd.scope === "all" ? "all" : "mine"));
      }
      case "post-report": {
        const rec = await hc.get(target);
        const outcome = await postReport(rec, siblingDir(rec), cmd.text, issues!.tool, reports!);
        return "url" in outcome ? ok(cmd, { url: outcome.url }) : fail(cmd, outcome.error, outcome.detail);
      }
      case "spectra":
      case "spectra-doc": {
        const dir = siblingDir(await hc.get(target));
        if (!dir) return fail(cmd, "spectra_failed", "no working directory for target");
        if (cmd.action === "spectra") return ok(cmd, await listSpectra(dir, issues!.tool));
        return ok(cmd, await readSpectraDoc(dir, cmd.text, issues!.tool));
      }
      case "skills": {
        // Needs no tool runner: only files under the session directory and the agent user's home are read.
        const dir = siblingDir(await hc.get(target));
        if (!dir) return fail(cmd, "skills_failed", "no working directory for target");
        return ok(cmd, await listSkills(dir, dirs?.home ?? homedir()));
      }
    }
  } catch (err) {
    if (err instanceof IssuesFailure) return fail(cmd, "issues_failed", err.detail);
    if (err instanceof SpectraFailure) return fail(cmd, "spectra_failed", err.detail);
    if (err instanceof HcFailure) return fail(cmd, "hc_failed", err.detail);
    return fail(cmd, "hc_failed", String(err).slice(0, LIMITS.hcStderrChars));
  }
  return fail(cmd, "action_not_allowed");
}
