// Launch options for `create`, read from this host's agent.json. Only `id` and `label` ever leave
// the host; the page picks an id and the agent maps it to an argv from its own config.

import type { LauncherInfo } from "../../shared/protocol.ts";

export interface Launcher {
  id: string;
  label: string;
  argv: string[];
  /** argv[0] is `claude` or ends in `/claude`: started through the fixed claude script, no tag. */
  claude: boolean;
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

const BUILTIN: Launcher[] = [{ id: "claude", label: "Claude Code", argv: ["claude"], claude: true }];

export function isClaudeProgram(argv0: string): boolean {
  return argv0 === "claude" || argv0.endsWith("/claude");
}

/** Validate the config's `launchers` and `defaultLauncher`; throws an Error naming the bad field. */
export function parseLaunchers(cfg: { launchers?: unknown; defaultLauncher?: unknown }): LauncherSet {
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
      const { id, label, argv } = entry as Record<string, unknown>;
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
      return { id, label, argv: [...args], claude: isClaudeProgram(args[0]!) };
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
export function launcherInfo(set: LauncherSet): LauncherInfo[] {
  return set.launchers.map(({ id, label }) => ({ id, label }));
}

/** Ids of the launchers that tag their terminals (non-Claude). */
export function taggedIds(set: LauncherSet): string[] {
  return set.launchers.filter((l) => !l.claude).map((l) => l.id);
}
