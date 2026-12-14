// The `post-report` action: posts a session report the owner reviewed as a comment on its issue.
// The body is built here from the report the agent itself read, never taken from a frame; the
// browser only names the report by id (design "The agent builds the comment body").

import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { LIMITS, type IssueProvider } from "../../shared/protocol.ts";
import type { HcTerminalRecord } from "./hc.ts";
import { providerOf, TOOL_STEPS, type Tool, type ToolOutput } from "./issues.ts";
import type { RecapReader } from "./recap.ts";
import { reportComment } from "./report.ts";

/** Report ids the agent posted, with the comment URL (`""` when the CLI printed none). */
export interface PostedStore {
  get(id: string): string | undefined;
  record(id: string, url: string): Promise<void>;
}

/**
 * Posted ids kept in a JSON file (latest `LIMITS.maxPostedReports`) so a restart does not post twice.
 * A missing or malformed file starts empty; a failed write is logged and the id stays in memory.
 */
export function createPostedStore(path: string, log: (msg: string) => void = () => {}): PostedStore {
  const ids = new Map<string, string>();
  try {
    const saved = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (Array.isArray(saved)) {
      for (const e of saved) {
        const x = e as { id?: unknown; url?: unknown } | null;
        if (typeof x?.id === "string" && typeof x.url === "string") ids.set(x.id, x.url);
      }
    }
  } catch {
    // nothing recorded yet
  }
  return {
    get: (id) => ids.get(id),
    async record(id, url) {
      ids.delete(id);
      ids.set(id, url);
      while (ids.size > LIMITS.maxPostedReports) ids.delete(ids.keys().next().value!);
      try {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, JSON.stringify([...ids].map(([i, u]) => ({ id: i, url: u }))));
      } catch (err) {
        log(`posted-reports not saved: ${String(err)}`);
      }
    },
  };
}

/** What `post-report` needs besides the git/gh/glab runner. */
export interface ReportDeps {
  reader: RecapReader;
  posted: PostedStore;
}

export type PostOutcome = { url: string } | { error: "report_changed" | "no_issue" | "post_failed"; detail?: string };

/** The comment call: `<issue>` and `<body>` are each one argv element. */
export function postArgs(provider: IssueProvider, issue: number, body: string): ["gh" | "glab", string[]] {
  return provider === "github" ? ["gh", ["issue", "comment", String(issue), "--body", body]] : ["glab", ["issue", "note", String(issue), "--message", body]];
}

function failure(program: string, out: ToolOutput): PostOutcome {
  if (out.timedOut) return { error: "post_failed", detail: `${program} timed out after ${LIMITS.toolTimeoutMs} ms` };
  if (out.overflow) return { error: "post_failed", detail: `${program} output exceeded ${LIMITS.toolMaxBytes} bytes` };
  const line = out.stderr.split("\n").find((l) => l.trim() !== "");
  return { error: "post_failed", detail: (line?.trim() || `${program} exit ${out.code}`).slice(0, LIMITS.hcStderrChars) };
}

// One post per report id at a time: a second press waits for the first one's outcome.
const inFlight = new Map<string, Promise<PostOutcome>>();

/**
 * Post the current report of the Claude Code terminal `rec` (as `hc get` gave it) when its id is `id`.
 * `dir` is the directory `create` uses beside that terminal.
 */
export async function postReport(rec: HcTerminalRecord, dir: string | undefined, id: unknown, tool: Tool, deps: ReportDeps): Promise<PostOutcome> {
  const fg = rec.foreground as { pid?: unknown } | null | undefined;
  const facts = typeof fg?.pid === "number" ? await deps.reader.readAll(fg.pid) : {};
  const found = facts.report && "report" in facts.report ? facts.report.report : undefined;
  if (!found || typeof id !== "string" || found.id !== id) return { error: "report_changed" };
  if (found.issue === null) return { error: "no_issue" };
  const recorded = deps.posted.get(id);
  if (found.postedUrl !== undefined || recorded !== undefined) return { url: found.postedUrl ?? recorded! };
  const running = inFlight.get(id);
  if (running) return running;
  const issue = found.issue;
  const run = (async (): Promise<PostOutcome> => {
    if (!dir) return { error: "post_failed", detail: "no working directory for target" };
    const top = await tool(...TOOL_STEPS.root, dir);
    const root = top.stdout.trim();
    if (top.code !== 0 || root === "") return { error: "post_failed", detail: "not a git repository" };
    const [program, args] = postArgs(await providerOf(root, tool), issue, reportComment(found));
    const out = await tool(program, args, root);
    if (out.code !== 0 || out.timedOut || out.overflow) return failure(program, out);
    const url = /https:\/\/\S+/.exec(out.stdout)?.[0] ?? "";
    await deps.posted.record(id, url);
    return { url };
  })();
  inFlight.set(id, run);
  try {
    return await run;
  } finally {
    inFlight.delete(id);
  }
}
