// The only way a command from the hub reaches herdr-core. Enforced here, on the host, so that a
// compromised Worker or dashboard still cannot get past it.

import { ACTIONS, ALLOWED_KEYS, LIMITS, type CmdFrame, type ErrorCode, type ResultFrame } from "../../shared/protocol.ts";
import { HcFailure, type Hc } from "./hc.ts";
import { isLocal, toTerminal } from "./terminals.ts";
import type { ScreenWatcher } from "./watch.ts";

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

/** Run one command. Returns null for a frame too malformed to answer (no string `id`). */
export async function handleCmd(cmd: CmdFrame, hc: Hc, watcher?: ScreenWatcher): Promise<ResultFrame | null> {
  if (typeof cmd.id !== "string") return null;
  if (!(ACTIONS as readonly string[]).includes(cmd.action)) return fail(cmd, "action_not_allowed");
  if ((cmd.action === "watch" || cmd.action === "unwatch") && !watcher) return fail(cmd, "action_not_allowed");

  try {
    if (cmd.action === "list") {
      const terminals = (await hc.ls()).filter((r) => typeof r.address === "string" && isLocal(r.address)).map(toTerminal);
      return ok(cmd, terminals);
    }

    // Every other action acts on one target.
    const target = cmd.target;
    if (typeof target !== "string" || !TARGET_PATTERN.test(target)) return fail(cmd, "target_not_allowed");
    if (cmd.action === "key" && !isAllowedKey(cmd.key)) return fail(cmd, "key_not_allowed");
    if (cmd.action === "send" && !isAllowedText(cmd.text)) return fail(cmd, "text_not_allowed");
    // Ending a lease needs no live target: the terminal may already be gone.
    if (cmd.action === "unwatch") {
      watcher!.unwatch(cmd.origin ?? "", target);
      return ok(cmd, {});
    }

    // Re-resolve the target now; never trust the dashboard's copy of the list.
    const record = (await hc.ls()).find((r) => r.address === target);
    if (!record || record.agent !== "claude-code" || record.state !== "live") return fail(cmd, "target_not_allowed");

    switch (cmd.action) {
      case "read":
        return ok(cmd, await hc.read(target));
      case "send":
        return ok(cmd, await hc.send(target, cmd.text as string));
      case "key":
        return ok(cmd, await hc.keys(target, cmd.key as string));
      case "interrupt":
        return ok(cmd, await hc.interrupt(target));
      case "watch":
        if (watcher!.watch(cmd.origin ?? "", target) === "watch_limit") return fail(cmd, "watch_limit");
        return ok(cmd, { leaseMs: LIMITS.watchLeaseMs });
    }
  } catch (err) {
    if (err instanceof HcFailure) return fail(cmd, "hc_failed", err.detail);
    return fail(cmd, "hc_failed", String(err).slice(0, LIMITS.hcStderrChars));
  }
  return fail(cmd, "action_not_allowed");
}
