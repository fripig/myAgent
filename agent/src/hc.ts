// Thin wrapper over the herdr-core CLI (`hc`). Every call goes through an argv array (never a
// shell string), is limited to a fixed set of subcommands, and runs without the HC_* variables of
// any herdr-core terminal the agent may have been started from, so prompts are not wrapped in
// `<hc from=…>` and nothing is attributed to that terminal.

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { LIMITS, type ErrorCode } from "../../shared/protocol.ts";
import type { Launcher } from "./launchers.ts";

export const HC_SUBCOMMANDS = ["ls", "events", "get", "read", "send", "keys", "interrupt", "run", "kill", "rm", "connect"] as const;

/**
 * The only program `create` starts: a login shell (so the session gets the owner's PATH, which
 * launchd does not give the agent) that execs `claude` with the arguments after `csr` ($0).
 * The session name arrives as its own argv element and is never part of the script.
 */
export const CREATE_ARGV = ["/bin/zsh", "-lc", 'exec claude "$@"', "csr"] as const;

/**
 * A Claude launcher with `configDir`: the folder comes as $1 (never part of the script text) and becomes
 * CLAUDE_CONFIG_DIR after the login profile has run, so the launcher's account wins over a profile setting.
 */
export const CREATE_ACCOUNT_ARGV = ["/bin/zsh", "-lc", 'export CLAUDE_CONFIG_DIR="$1"; shift; exec claude "$@"', "csr"] as const;

/**
 * The login shell a tagged (non-Claude) launcher starts through: it execs the launcher's argv,
 * which comes only from this host's config and follows `csr` ($0) as separate argv elements.
 */
export const TAGGED_ARGV = ["/bin/zsh", "-lc", 'exec "$@"', "csr"] as const;

/** herdr-core label that marks a terminal started by a tagged launcher, and the one holding its name. */
export const LAUNCHER_LABEL = "csr.launcher";
export const NAME_LABEL = "csr.name";
export type HcSubcommand = (typeof HC_SUBCOMMANDS)[number];

export interface RunOutput {
  stdout: string;
  stderr: string;
  /** Exit code; null when the process was killed. */
  code: number | null;
  timedOut: boolean;
}

/** Runs `hc <args>` and resolves with its output; never rejects. */
export type HcRunner = (args: string[], timeoutMs: number) => Promise<RunOutput>;

export class HcFailure extends Error {
  readonly code: ErrorCode = "hc_failed";
  readonly detail: string;
  constructor(detail: string) {
    super(`hc failed: ${detail}`);
    this.detail = detail.slice(0, LIMITS.hcStderrChars);
  }
}

/** process.env without the variables that tie `hc` to a calling herdr-core terminal. */
export function hcEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) {
    if (!k.startsWith("HC_")) out[k] = v;
  }
  return out;
}

export function execRunner(hcPath: string): HcRunner {
  return (args, timeoutMs) =>
    new Promise((resolve) => {
      execFile(
        hcPath,
        args,
        { env: hcEnv(), timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: 8 * 1024 * 1024, encoding: "utf8" },
        (err, stdout, stderr) => {
          const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
          const timedOut = Boolean(e?.killed);
          const code = e == null ? 0 : typeof e.code === "number" ? e.code : null;
          const extra = e && typeof e.code === "string" ? `${e.code}: ${e.message}` : "";
          resolve({ stdout: stdout ?? "", stderr: (stderr ?? "") + extra, code, timedOut });
        },
      );
    });
}

/** Keep the last `maxLines` lines, then the last `maxBytes` bytes (cut on a character boundary). */
export function trimRead(text: string, maxLines = LIMITS.readMaxLines, maxBytes = LIMITS.readMaxBytes): string {
  const hadTrailingNewline = text.endsWith("\n");
  let lines = text.split("\n");
  if (hadTrailingNewline) lines.pop();
  if (lines.length > maxLines) lines = lines.slice(-maxLines);
  let out = lines.join("\n") + (hadTrailingNewline ? "\n" : "");
  const buf = Buffer.from(out, "utf8");
  if (buf.length > maxBytes) {
    let start = buf.length - maxBytes;
    // Skip UTF-8 continuation bytes so the cut lands on a character boundary.
    while (start < buf.length && (buf[start]! & 0xc0) === 0x80) start++;
    out = buf.subarray(start).toString("utf8");
  }
  return out;
}

export interface HcTerminalRecord {
  address: string;
  agent?: string;
  cwd?: string;
  state?: string;
  status?: unknown;
  turn?: number;
  where?: string;
  name?: string;
  [k: string]: unknown;
}

export interface Hc {
  ls(): Promise<HcTerminalRecord[]>;
  /** Live terminals carrying the label `csr.launcher=<id>`. */
  lsTagged(id: string): Promise<HcTerminalRecord[]>;
  get(target: string): Promise<HcTerminalRecord>;
  read(target: string): Promise<string>;
  send(target: string, text: string): Promise<unknown>;
  keys(target: string, key: string): Promise<unknown>;
  interrupt(target: string): Promise<unknown>;
  /**
   * Start `launcher` (default: plain Claude Code) in `cwd`, in Herdr desktop space `space` when
   * given; returns the new address. A Claude launcher gets the name as `-n` and `prompt` as its
   * first message; a tagged launcher gets the `csr.launcher`/`csr.name` labels and no prompt.
   */
  create(cwd: string, name: string | undefined, space: string | undefined, prompt?: string, launcher?: Launcher): Promise<{ address: string }>;
  /** End the terminal's program, then remove it (this closes its Herdr desktop tab). */
  close(target: string): Promise<unknown>;
}

export function createHc(run: HcRunner, timeoutMs: number = LIMITS.hcTimeoutMs): Hc {
  async function call(sub: HcSubcommand, rest: string[]): Promise<string> {
    if (!(HC_SUBCOMMANDS as readonly string[]).includes(sub) || sub === "events" || sub === "connect") {
      throw new HcFailure(`subcommand not allowed: ${sub}`);
    }
    const out = await run([sub, ...rest], timeoutMs);
    if (out.timedOut) throw new HcFailure(`timed out after ${timeoutMs} ms`);
    if (out.code !== 0) throw new HcFailure(out.stderr.trim() || out.stdout.trim() || `exit ${out.code}`);
    return out.stdout;
  }
  function json(text: string): unknown {
    try {
      return JSON.parse(text);
    } catch {
      throw new HcFailure("unparseable hc output");
    }
  }
  return {
    async ls() {
      const v = json(await call("ls", ["--json"])) as { terminals?: unknown };
      return Array.isArray(v.terminals) ? (v.terminals as HcTerminalRecord[]) : [];
    },
    async lsTagged(id) {
      const v = json(await call("ls", ["--json", "--label", `${LAUNCHER_LABEL}=${id}`])) as { terminals?: unknown };
      return Array.isArray(v.terminals) ? (v.terminals as HcTerminalRecord[]) : [];
    },
    async get(target) {
      return json(await call("get", ["--json", target])) as HcTerminalRecord;
    },
    async read(target) {
      return trimRead(await call("read", ["--lines", String(LIMITS.readHistoryLines), target]));
    },
    async send(target, text) {
      // `--` ends option parsing: without it a prompt such as "--force" becomes a flag (verified with hc 0.1.22).
      return json(await call("send", ["--json", target, "--", text]));
    },
    async keys(target, key) {
      return json(await call("keys", ["--json", target, key]));
    },
    async interrupt(target) {
      return json(await call("interrupt", ["--json", target]));
    },
    async create(cwd, name, space, prompt, launcher) {
      const args = ["--bg", "--json", "--no-parent", "--cwd", cwd];
      if (space !== undefined) args.push("--label", `herdr.space=${space}`);
      if (launcher === undefined || launcher.claude) {
        // Extra arguments of a Claude launcher (e.g. --model opus) go before the name and prompt.
        const program = launcher?.configDir === undefined ? [...CREATE_ARGV] : [...CREATE_ACCOUNT_ARGV, launcher.configDir];
        args.push("--", ...program, ...(launcher?.argv.slice(1) ?? []));
        if (name !== undefined) args.push("-n", name);
        // claude's positional prompt: the session starts with this message. Only agent-built text reaches here.
        if (prompt !== undefined) args.push(prompt);
      } else {
        if (prompt !== undefined) throw new HcFailure(`launcher ${launcher.id} takes no prompt`);
        args.push("--label", `${LAUNCHER_LABEL}=${launcher.id}`);
        if (name !== undefined) args.push("--label", `${NAME_LABEL}=${name}`);
        args.push("--", ...TAGGED_ARGV, ...launcher.argv);
      }
      const out = json(await call("run", args)) as { address?: unknown };
      if (typeof out?.address !== "string" || out.address === "") throw new HcFailure("hc run printed no address");
      return { address: out.address };
    },
    async close(target) {
      await call("kill", ["--json", target]);
      return json(await call("rm", ["--json", target]));
    },
  };
}

/** Start `hc events --json`, the one long-lived hc process; the caller owns its lifecycle. */
export function spawnEvents(hcPath: string): ChildProcess {
  return spawn(hcPath, ["events", "--json"], { env: hcEnv(), stdio: ["ignore", "pipe", "pipe"] });
}
