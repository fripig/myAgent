// Turning herdr-core records into protocol `Terminal`s.

import type { SessionReport, Terminal } from "../../shared/protocol.ts";
import type { HcTerminalRecord } from "./hc.ts";

/** A terminal on this computer: herdr-core prints remote ones as `<machine>/<address>`. */
export function isLocal(address: string): boolean {
  return !address.includes("/");
}

interface StatusObject {
  state?: unknown;
  kind?: unknown;
  msg?: unknown;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v !== "" ? v : undefined;
}

/**
 * Normalise an `hc ls` / `hc get` record. `status` is a string in `hc ls` and an object
 * (`{ state, kind?, msg? }`) in `hc get` and `hc events`; both are accepted.
 */
export function toTerminal(r: HcTerminalRecord): Terminal {
  const t: Terminal = {
    address: r.address,
    agent: str(r.agent) ?? "",
    cwd: str(r.cwd) ?? "",
    state: str(r.state) ?? "",
    status: "",
    turn: typeof r.turn === "number" ? r.turn : 0,
  };
  const where = str(r.where);
  if (where) t.where = where;
  const name = str(r.name);
  if (name) t.name = name;
  const launcher = str(r.launcher);
  if (launcher) t.launcher = launcher;
  const recap = str(r.recap);
  if (recap && typeof r.recapAt === "number" && Number.isFinite(r.recapAt)) {
    t.recap = recap;
    t.recapAt = r.recapAt;
  }
  // The report was built and checked by the agent itself (report.ts); only its presence is checked here.
  if (typeof r.report === "object" && r.report !== null && !Array.isArray(r.report)) t.report = r.report as SessionReport;
  else if (typeof r.reportInvalid === "number" && Number.isFinite(r.reportInvalid)) t.reportInvalid = r.reportInvalid;
  const dir = str(r.dir);
  if (dir) t.dir = dir;
  const sessionName = str(r.sessionName);
  if (sessionName) t.sessionName = sessionName;
  applyStatus(t, r.status);
  return t;
}

/** Copy a string status or a status object onto `t`, replacing any earlier status detail. */
export function applyStatus(t: Terminal, status: unknown): void {
  delete t.statusKind;
  delete t.statusMsg;
  if (typeof status === "string") {
    t.status = status;
    return;
  }
  if (status && typeof status === "object") {
    const s = status as StatusObject;
    t.status = str(s.state) ?? "";
    const kind = str(s.kind);
    if (kind) t.statusKind = kind;
    const msg = str(s.msg);
    if (msg) t.statusMsg = msg;
    return;
  }
  t.status = "";
}
