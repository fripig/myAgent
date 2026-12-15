// Launch options for `create`, read from this host's agent.json. Only `id` and `label` ever leave
// the host; the page picks an id and the agent maps it to an argv from its own config.

import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { LauncherInfo } from "../../shared/protocol.ts";

export interface Launcher {
  id: string;
  label: string;
  argv: string[];
  /** argv[0] is `claude` or ends in `/claude`: started through the fixed claude script, no tag. */
  claude: boolean;
  /** Claude launchers only: the account's Claude Code config folder (CLAUDE_CONFIG_DIR), resolved and checked at start. */
  configDir?: string;
}

export interface LauncherSet {
  launchers: Launcher[];
  defaultLauncher: string;
}

export const LAUNCHER_ID = /^[a-z0-9-]{1,32}$/;
const MAX_LAUNCHERS = 8;
const MAX_ARGV = 16;
const MAX_LABEL = 32;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
const MAX_CONFIG_DIR = 1024;

const isDirectory = (p: string): boolean => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/** `configDir` as an absolute path: absolute as given, or `~/` under `home`; throws naming the field. */
function resolveConfigDir(value: unknown, claude: boolean, at: string, home: string, isDir: (p: string) => boolean): string {
  const field = `${at}.configDir`;
  if (!claude) throw new Error(`${field} is allowed only on a Claude launcher`);
  if (typeof value !== "string" || value === "" || [...value].length > MAX_CONFIG_DIR || value.includes("\0")) {
    throw new Error(`${field} must be 1 to ${MAX_CONFIG_DIR} characters without NUL`);
  }
  let path: string;
  if (value.startsWith("~/")) path = join(home, value.slice(2));
  else if (isAbsolute(value)) path = value;
  else throw new Error(`${field} must be an absolute path or start with ~/`);
  if (!isDir(path)) throw new Error(`${field} is not a directory: ${path}`);
  return path;
}

const BUILTIN: Launcher[] = [{ id: "claude", label: "Claude Code", argv: ["claude"], claude: true }];

export function isClaudeProgram(argv0: string): boolean {
  return argv0 === "claude" || argv0.endsWith("/claude");
}

/** Validate the config's `launchers` and `defaultLauncher`; throws an Error naming the bad field. */
export function parseLaunchers(
  cfg: { launchers?: unknown; defaultLauncher?: unknown },
  home: string = homedir(),
  isDir: (path: string) => boolean = isDirectory,
): LauncherSet {
  let launchers: Launcher[];
  if (cfg.launchers === undefined) {
    launchers = BUILTIN.map((l) => ({ ...l, argv: [...l.argv] }));
  } else {
    const raw = cfg.launchers;
    if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_LAUNCHERS) {
      throw new Error(`launchers must hold 1 to ${MAX_LAUNCHERS} entries`);
    }
    const seen = new Set<string>();
    launchers = raw.map((entry: unknown, i) => {
      const at = `launchers[${i}]`;
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) throw new Error(`${at} must be an object`);
      const { id, label, argv, configDir } = entry as Record<string, unknown>;
      if (typeof id !== "string" || !LAUNCHER_ID.test(id)) throw new Error(`${at}.id must match ${LAUNCHER_ID.source}`);
      if (seen.has(id)) throw new Error(`duplicate ${at}.id: ${id}`);
      seen.add(id);
      if (typeof label !== "string" || label.length < 1 || [...label].length > MAX_LABEL || CONTROL.test(label)) {
        throw new Error(`${at}.label must be 1 to ${MAX_LABEL} characters without control characters`);
      }
      if (
        !Array.isArray(argv) ||
        argv.length < 1 ||
        argv.length > MAX_ARGV ||
        !argv.every((a) => typeof a === "string" && a !== "" && !a.includes("\0"))
      ) {
        throw new Error(`${at}.argv must be 1 to ${MAX_ARGV} non-empty strings without NUL`);
      }
      const args = argv as string[];
      const launcher: Launcher = { id, label, argv: [...args], claude: isClaudeProgram(args[0]!) };
      if (configDir !== undefined) launcher.configDir = resolveConfigDir(configDir, launcher.claude, at, home, isDir);
      return launcher;
    });
  }
  let defaultLauncher = launchers[0]!.id;
  if (cfg.defaultLauncher !== undefined) {
    if (typeof cfg.defaultLauncher !== "string" || !launchers.some((l) => l.id === cfg.defaultLauncher)) {
      throw new Error("defaultLauncher must name an id in launchers");
    }
    defaultLauncher = cfg.defaultLauncher;
  }
  return { launchers, defaultLauncher };
}

/** What the page may see of the launchers: id and label, in config order. */
export function launcherInfo(set: LauncherSet, hasReportSkill: (l: Launcher) => boolean = () => true): LauncherInfo[] {
  return set.launchers.map((l) => (hasReportSkill(l) ? { id: l.id, label: l.label } : { id: l.id, label: l.label, reportSkill: false as const }));
}

/** The Claude Code config folder a Claude launcher's sessions use: its `configDir`, else `<home>/.claude`; none for tagged ones. */
export function reportSkillFolder(l: Launcher, home: string): string | undefined {
  return l.claude ? (l.configDir ?? join(home, ".claude")) : undefined;
}

/** Whether `folder` has the csr-report skill (a symlinked skill counts). */
export function folderHasReportSkill(folder: string, exists: (path: string) => boolean = existsSync): boolean {
  return exists(join(folder, "skills", "csr-report", "SKILL.md"));
}

/** One start log line per Claude launcher whose folder lacks the skill, with the command that installs it from `repo`. */
export function reportSkillWarnings(set: LauncherSet, home: string, repo: string, has: (folder: string) => boolean): string[] {
  return set.launchers.flatMap((l) => {
    const folder = reportSkillFolder(l, home);
    if (folder === undefined || has(folder)) return [];
    const skills = join(folder, "skills");
    return [
      `launcher ${l.id}: ${folder} has no csr-report skill, so its sessions write no report; install it with: mkdir -p ${skills} && ln -s ${join(repo, "skills", "csr-report")} ${join(skills, "csr-report")}`,
    ];
  });
}

/** Ids of the launchers that tag their terminals (non-Claude). */
export function taggedIds(set: LauncherSet): string[] {
  return set.launchers.filter((l) => !l.claude).map((l) => l.id);
}
