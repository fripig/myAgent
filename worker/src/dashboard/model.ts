// Dashboard state, kept free of the DOM so it can be tested with `node --test`.

import { needsInput, terminalLabel, type Frame, type ResultFrame, type ScreenFrame, type Terminal } from "../../../shared/protocol.ts";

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
}

export interface HostGroup {
  host: string;
  online: boolean;
  rows: Row[];
}

export interface View {
  needsInput: Row[];
  hosts: HostGroup[];
}

const byLabel = (a: Row, b: Row) => a.label.localeCompare(b.label) || a.address.localeCompare(b.address);

/** Claude Code terminals only, grouped by host, with the ones needing input pinned on top. */
export function view(m: Model): View {
  const groups: HostGroup[] = [];
  const pinned: Row[] = [];
  for (const host of [...m.hosts.keys()].sort()) {
    const h = m.hosts.get(host)!;
    const rows: Row[] = [];
    for (const t of h.terminals.values()) {
      if (t.agent !== "claude-code") continue;
      const row: Row = { host, address: t.address, label: terminalLabel(t), status: t.status, online: h.online };
      if (t.statusMsg) row.statusMsg = t.statusMsg;
      rows.push(row);
      if (needsInput(t)) pinned.push(row);
    }
    rows.sort(byLabel);
    groups.push({ host, online: h.online, rows });
  }
  pinned.sort((a, b) => a.host.localeCompare(b.host) || byLabel(a, b));
  return { needsInput: pinned, hosts: groups };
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

// ---------- live screen ----------

export interface LiveScreen {
  seq: number;
  lines: string[];
}

/** Apply a `screen` frame; "resync" when a `changes` frame does not follow the last applied `seq`. */
export function applyScreenFrame(live: LiveScreen | null, f: ScreenFrame): LiveScreen | "resync" {
  if (Array.isArray(f.full)) return { seq: f.seq, lines: [...f.full] };
  if (!live || f.seq !== live.seq + 1) return "resync";
  const length = typeof f.length === "number" ? f.length : live.lines.length;
  const lines = Array.from({ length }, (_, i) => live.lines[i] ?? "");
  for (const [i, text] of f.changes ?? []) if (i >= 0 && i < length) lines[i] = text;
  return { seq: f.seq, lines };
}

/** History from the last `read` above, the live screen replacing its last lines. */
export function composeScreen(history: string, live: readonly string[] | null): string {
  if (!live) return history;
  const lines = history.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return [...lines.slice(0, Math.max(0, lines.length - live.length)), ...live].join("\n");
}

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
