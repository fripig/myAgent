// The connection loop: one outbound WebSocket to the hub, one `hc events` follower, periodic snapshots.

import { createInterface } from "node:readline";
import type { ChildProcess } from "node:child_process";
import { parseFrame, type CmdFrame, type Frame } from "../../shared/protocol.ts";
import { handleCmd, siblingDir, taggedTerminals, type DirCheck, type IssueDeps } from "./allowlist.ts";
import { launcherInfo, parseLaunchers, type Launcher, type LauncherSet } from "./launchers.ts";
import { NAME_LABEL } from "./hc.ts";
import { TermWatcher } from "./watch.ts";
import type { Attacher } from "./attach.ts";
import { HcFailure } from "./hc.ts";
import { Backoff, BACKOFF_RESET_AFTER_MS } from "./backoff.ts";
import type { Hc, HcTerminalRecord } from "./hc.ts";
import { StatusTracker, realClock, type Clock } from "./status.ts";
import { isLocal } from "./terminals.ts";
import type { RecapReader, TranscriptFacts } from "./recap.ts";
import type { PostedStore } from "./post.ts";

export const SNAPSHOT_INTERVAL_MS = 60_000;
export const EVENTS_RESTART_MS = 2000;
/** Coalesce snapshot refreshes triggered by unknown terminals. */
export const REFRESH_DEBOUNCE_MS = 1000;
/** How long a terminal whose foreground pid has no Claude Code session file goes without another `hc get` (estimate: Claude Code restarts in the same terminal are rare). */
export const NO_SESSION_RECHECK_MS = 10 * 60_000;

export interface AgentConfig {
  /** wss://<worker host>/agent */
  hubUrl: string;
  /** This host's bearer token (one entry of the Worker's AGENT_TOKENS). */
  token: string;
  /** Cloudflare Access service token; omitted only for local `wrangler dev`. */
  accessClientId?: string;
  accessClientSecret?: string;
}

/** The subset of the WebSocket API the agent uses (Node's global WebSocket satisfies it). */
export interface WsLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

export interface EventsProcess {
  onLine(cb: (line: string) => void): void;
  onExit(cb: () => void): void;
  kill(): void;
}

export interface AgentDeps {
  config: AgentConfig;
  hc: Hc;
  /** Opens terminal streams for screen watch (`hc connect`). */
  attacher: Attacher;
  connect(url: string, headers: Record<string, string>): WsLike;
  startEvents(): EventsProcess;
  /** git/gh/glab runner for `issues` and `create` with an issue; without it `issues` is refused. */
  issues?: IssueDeps;
  /** Launch options from the config; default: the built-in Claude Code only. */
  launchers?: LauncherSet;
  /** Whether a Claude launcher's config folder has the csr-report skill; without it every launcher counts as having it. */
  reportSkill?: (launcher: Launcher) => boolean;
  /** Checks a `create` directory against the home directory; without it `create` with `cwd` is refused. */
  dirs?: DirCheck;
  /** Reads Claude Code recaps for snapshots; without it no terminal carries a recap. */
  recap?: RecapReader;
  /** Report ids this agent posted; with `recap` and `issues` it enables `post-report`. */
  posted?: PostedStore;
  clock?: Clock;
  backoff?: Backoff;
  log?: (msg: string) => void;
}

const OPEN = 1;

export function eventsFromChild(child: ChildProcess): EventsProcess {
  const rl = createInterface({ input: child.stdout! });
  return {
    onLine: (cb) => rl.on("line", cb),
    onExit: (cb) => child.on("exit", cb),
    kill: () => child.kill("SIGTERM"),
  };
}

export class Agent {
  private ws: WsLike | null = null;
  private events: EventsProcess | null = null;
  private timers = new Set<unknown>();
  private connTimers = new Set<unknown>();
  private refreshScheduled = false;
  /**
   * The terminals of the last snapshot the hub got, as JSON; null when the hub's copy may differ
   * (new connection, or a status frame changed it). An unchanged periodic snapshot is not re-sent.
   */
  private lastSnapshotKey: string | null = null;
  /** Foreground pid of each Claude Code terminal, whether it had a session file, and when `hc get` gave it. */
  private recapPids = new Map<string, { pid: number; session: boolean; at: number }>();
  /** Claude Code's directory per address from the last successful `hc get` (null: that record had none). */
  private claudeDirs = new Map<string, string | null>();
  private stopped = false;
  readonly tracker: StatusTracker;
  private readonly clock: Clock;
  private readonly backoff: Backoff;
  private readonly log: (msg: string) => void;
  private readonly deps: AgentDeps;
  private readonly watcher: TermWatcher;
  private readonly launchers: LauncherSet;

  constructor(deps: AgentDeps) {
    this.deps = deps;
    this.launchers = deps.launchers ?? parseLaunchers({});
    this.clock = deps.clock ?? realClock;
    this.backoff = deps.backoff ?? new Backoff();
    this.log = deps.log ?? ((m) => console.log(`${new Date().toISOString()} ${m}`));
    this.tracker = new StatusTracker(
      (f) => {
        this.lastSnapshotKey = null;
        this.sendFrame(f);
      },
      () => this.scheduleRefresh(),
      this.clock,
    );
    this.watcher = new TermWatcher({
      getSize: async (t) => {
        const r = await deps.hc.get(t);
        if (typeof r.cols !== "number" || typeof r.rows !== "number") throw new HcFailure(`hc get ${t}: no size`);
        return { cols: r.cols, rows: r.rows };
      },
      attacher: deps.attacher,
      emit: (f) => this.sendFrame(f),
      clock: this.clock,
    });
  }

  start(): void {
    this.startEvents();
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    for (const h of [...this.timers, ...this.connTimers]) this.clock.clearTimeout(h);
    this.timers.clear();
    this.connTimers.clear();
    this.tracker.dispose();
    this.watcher.stop();
    this.events?.kill();
    this.ws?.close(1000, "agent stopping");
  }

  private later(set: Set<unknown>, fn: () => void, ms: number): void {
    const h = this.clock.setTimeout(() => {
      set.delete(h);
      fn();
    }, ms);
    set.add(h);
  }

  private connect(): void {
    if (this.stopped) return;
    const { config } = this.deps;
    const headers: Record<string, string> = { Authorization: `Bearer ${config.token}` };
    if (config.accessClientId && config.accessClientSecret) {
      headers["CF-Access-Client-Id"] = config.accessClientId;
      headers["CF-Access-Client-Secret"] = config.accessClientSecret;
    }
    let ws: WsLike;
    try {
      ws = this.deps.connect(config.hubUrl, headers);
    } catch (err) {
      this.log(`connect threw: ${String(err)}`);
      this.reconnectLater();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.lastSnapshotKey = null;
      this.log("connected to hub");
      this.later(this.connTimers, () => this.backoff.reset(), BACKOFF_RESET_AFTER_MS);
      void this.refreshSnapshot();
      this.snapshotLoop();
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data !== "string") return;
      const frame = parseFrame(ev.data);
      if (frame?.type === "cmd") void this.onCmd(frame);
    };
    ws.onerror = () => {
      // A close event always follows; reconnecting happens there.
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      // Leases belong to browsers behind this connection; they re-watch after reconnecting.
      this.watcher.stop();
      for (const h of this.connTimers) this.clock.clearTimeout(h);
      this.connTimers.clear();
      this.reconnectLater();
    };
  }

  private reconnectLater(): void {
    if (this.stopped) return;
    const delay = this.backoff.next();
    this.log(`hub connection closed; retrying in ${delay} ms`);
    this.later(this.timers, () => this.connect(), delay);
  }

  private snapshotLoop(): void {
    this.later(
      this.connTimers,
      () => {
        void this.refreshSnapshot();
        this.snapshotLoop();
      },
      SNAPSHOT_INTERVAL_MS,
    );
  }

  private async onCmd(frame: CmdFrame): Promise<void> {
    const reports = this.deps.recap && this.deps.posted ? { reader: this.deps.recap, posted: this.deps.posted } : undefined;
    const result = await handleCmd(frame, this.deps.hc, this.watcher, this.deps.issues, this.launchers, this.deps.dirs, reports);
    if (result) this.sendFrame(result);
    // A created or closed terminal, or a posted report, changes the list: send it now rather than at the next minute.
    if (result?.ok && (frame.action === "create" || frame.action === "close" || frame.action === "post-report")) await this.refreshSnapshot();
  }

  private sendFrame(frame: Frame): void {
    if (this.ws && this.ws.readyState === OPEN) this.ws.send(JSON.stringify(frame));
  }

  /** Rebuild the snapshot from `hc ls`, filling status detail for blocked terminals from `hc get`. */
  async refreshSnapshot(): Promise<void> {
    // Recaps are looked up first: the slow lookup must not sit between `hc ls` and the snapshot,
    // or a status change that arrives meanwhile would be overwritten by the older `hc ls` status.
    const recaps = await this.lookupRecaps();
    let records: HcTerminalRecord[];
    try {
      records = (await this.deps.hc.ls()).filter((r) => typeof r.address === "string" && isLocal(r.address));
      // Terminals a non-Claude launcher started: herdr-core reports no agent for them, only the label.
      const tags = await taggedTerminals(this.deps.hc, this.launchers);
      records = await Promise.all(
        records.map(async (r) => {
          const launcher = tags.get(r.address);
          if (launcher !== undefined) {
            const tagged: HcTerminalRecord = { ...r, launcher };
            try {
              const labels = (await this.deps.hc.get(r.address)).labels as Record<string, unknown> | undefined;
              const name = labels?.[NAME_LABEL];
              if (typeof name === "string" && name !== "") tagged.name = name;
            } catch {
              // The name is cosmetic: list the terminal without it.
            }
            return tagged;
          }
          if (r.status !== "blocked") return r;
          try {
            const full = await this.deps.hc.get(r.address);
            if (r.agent === "claude-code") this.keepDir(r.address, full);
            return { ...r, status: full.status ?? r.status };
          } catch {
            return r;
          }
        }),
      );
    } catch (err) {
      this.log(`snapshot failed: ${String(err)}`);
      return;
    }
    await this.lookupDirs(records);
    records = records.map((r) => {
      const facts = r.launcher === undefined ? recaps.get(r.address) : undefined;
      let withRecap: HcTerminalRecord = facts?.recap ? { ...r, recap: facts.recap.recap, recapAt: facts.recap.recapAt } : r;
      if (facts?.sessionName) withRecap = { ...withRecap, sessionName: facts.sessionName };
      if (facts?.report) {
        if ("report" in facts.report) {
          const report = facts.report.report;
          const recorded = report.postedUrl === undefined ? this.deps.posted?.get(report.id) : undefined;
          withRecap = { ...withRecap, report: recorded === undefined ? report : { ...report, postedUrl: recorded } };
        } else {
          withRecap = { ...withRecap, reportInvalid: facts.report.invalid };
        }
      }
      const dir = r.agent === "claude-code" ? this.claudeDirs.get(r.address) : undefined;
      return dir ? { ...withRecap, dir } : withRecap;
    });
    const snap = {
      ...this.tracker.setSnapshot(records),
      launchers: launcherInfo(this.launchers, this.deps.reportSkill),
      defaultLauncher: this.launchers.defaultLauncher,
    };
    // Launchers are part of the key: installing a report skill changes them without touching any terminal.
    const key = JSON.stringify([snap.terminals, snap.launchers]);
    if (key === this.lastSnapshotKey) return;
    if (!this.ws || this.ws.readyState !== OPEN) return;
    this.lastSnapshotKey = key;
    this.sendFrame(snap);
  }

  /** The latest recap, report and session name of each live local Claude Code terminal, by address; any failure leaves a terminal out. */
  private async lookupRecaps(): Promise<Map<string, TranscriptFacts>> {
    const found = new Map<string, TranscriptFacts>();
    const reader = this.deps.recap;
    if (!reader) return found;
    let claude: HcTerminalRecord[];
    try {
      claude = (await this.deps.hc.ls()).filter((r) => typeof r.address === "string" && isLocal(r.address) && r.agent === "claude-code");
    } catch {
      return found;
    }
    const live = new Set(claude.map((r) => r.address));
    for (const a of this.recapPids.keys()) if (!live.has(a)) this.recapPids.delete(a);
    await Promise.all(
      claude.map(async (r) => {
        try {
          const pid = await this.recapPid(r.address, reader);
          const facts = pid === undefined ? undefined : await reader.readAll(pid);
          if (facts && (facts.recap || facts.report || facts.sessionName)) found.set(r.address, facts);
        } catch {
          // no recap for this terminal
        }
      }),
    );
    return found;
  }

  /**
   * The foreground pid of a Claude Code terminal when Claude Code's session file for it exists.
   * `hc get` runs for a new terminal, once the known pid's session file is gone (Claude Code restarted),
   * and for a pid without a session file only every `NO_SESSION_RECHECK_MS`.
   */
  private async recapPid(address: string, reader: RecapReader): Promise<number | undefined> {
    const known = this.recapPids.get(address);
    if (known && (await reader.hasSession(known.pid))) return known.pid;
    if (known && !known.session && this.clock.now() - known.at < NO_SESSION_RECHECK_MS) return undefined;
    this.recapPids.delete(address);
    const rec = await this.deps.hc.get(address);
    this.keepDir(address, rec);
    const fg = rec.foreground as { pid?: unknown } | null | undefined;
    if (typeof fg?.pid !== "number") return undefined;
    const session = await reader.hasSession(fg.pid);
    this.recapPids.set(address, { pid: fg.pid, session, at: this.clock.now() });
    return session ? fg.pid : undefined;
  }

  /** Remember the directory `create` would use beside this Claude Code terminal (or that it has none). */
  private keepDir(address: string, rec: HcTerminalRecord): void {
    this.claudeDirs.set(address, siblingDir(rec) ?? null);
  }

  /**
   * Read with `hc get` each listed Claude Code terminal not read yet; forget unlisted ones. A failed
   * `hc get` keeps nothing, so the next snapshot tries again. A Claude Code process keeps its directory.
   */
  private async lookupDirs(records: HcTerminalRecord[]): Promise<void> {
    const claude = records.filter((r) => r.agent === "claude-code");
    const listed = new Set(claude.map((r) => r.address));
    for (const a of this.claudeDirs.keys()) if (!listed.has(a)) this.claudeDirs.delete(a);
    await Promise.all(
      claude
        .filter((r) => !this.claudeDirs.has(r.address))
        .map(async (r) => {
          try {
            this.keepDir(r.address, await this.deps.hc.get(r.address));
          } catch {
            // no directory this time; the next snapshot asks again
          }
        }),
    );
  }

  private scheduleRefresh(): void {
    if (this.refreshScheduled) return;
    this.refreshScheduled = true;
    this.later(
      this.timers,
      () => {
        this.refreshScheduled = false;
        void this.refreshSnapshot();
      },
      REFRESH_DEBOUNCE_MS,
    );
  }

  private startEvents(): void {
    if (this.stopped) return;
    const ev = this.deps.startEvents();
    this.events = ev;
    ev.onLine((line) => {
      this.tracker.onEventLine(line);
      this.watcher.onEventLine(line);
    });
    ev.onExit(() => {
      if (this.stopped || this.events !== ev) return;
      this.log(`hc events exited; restarting in ${EVENTS_RESTART_MS} ms`);
      this.later(
        this.timers,
        () => {
          this.startEvents();
          void this.refreshSnapshot();
        },
        EVENTS_RESTART_MS,
      );
    });
  }
}
