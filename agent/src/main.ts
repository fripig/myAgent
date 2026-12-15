// Entry point: `node src/main.ts [config path]`. Started by launchd (see launchd/).

import { readFileSync, statSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Agent, eventsFromChild, type AgentConfig, type WsLike } from "./agent.ts";
import { createHc, execRunner, spawnEvents } from "./hc.ts";
import { createAttacher, spawnConnect } from "./attach.ts";
import { createTool, execProcessRunner } from "./issues.ts";
import { folderHasReportSkill, parseLaunchers, reportSkillFolder, reportSkillWarnings, type LauncherSet } from "./launchers.ts";
import { createRecapReader } from "./recap.ts";
import { fileURLToPath } from "node:url";
import { createPostedStore } from "./post.ts";
import { nodeDirs } from "./allowlist.ts";
import { AGENT_VERSION, startupLine } from "./version.ts";

const DEFAULT_CONFIG = join(homedir(), ".config", "claude-session-remote", "agent.json");

interface FileConfig extends AgentConfig {
  /** Path to herdr-core; default ~/.local/bin/herdr-core. */
  hcPath?: string;
  /** Launch options for `create`; see launchers.ts. */
  launchers?: unknown;
  defaultLauncher?: unknown;
}

function fatal(msg: string): never {
  console.error(msg);
  process.exit(1);
}

export function loadConfig(path: string): FileConfig {
  if (!existsSync(path)) fatal(`config not found: ${path}`);
  const mode = statSync(path).mode & 0o777;
  if (mode & 0o077) fatal(`config ${path} is readable by others (mode ${mode.toString(8)}); run: chmod 600 ${path}`);
  let cfg: FileConfig;
  try {
    cfg = JSON.parse(readFileSync(path, "utf8")) as FileConfig;
  } catch (err) {
    fatal(`config ${path} is not valid JSON: ${String(err)}`);
  }
  if (typeof cfg.hubUrl !== "string" || typeof cfg.token !== "string" || cfg.token.length < 32) {
    fatal("config needs hubUrl and a token of at least 32 characters");
  }
  const url = new URL(cfg.hubUrl);
  const local = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  if (url.protocol !== "wss:" && !(url.protocol === "ws:" && local)) fatal("hubUrl must be wss:// (ws:// only for localhost)");
  if (!local && !(cfg.accessClientId && cfg.accessClientSecret)) fatal("accessClientId and accessClientSecret are required for a remote hub");
  return cfg;
}

export function loadLaunchers(cfg: FileConfig, path: string): LauncherSet {
  try {
    return parseLaunchers(cfg);
  } catch (err) {
    fatal(`config ${path}: ${(err as Error).message}`);
  }
}

const configPath = process.argv[2] ?? DEFAULT_CONFIG;
console.log(`${new Date().toISOString()} ${startupLine(AGENT_VERSION, process.pid)}`);
const cfg = loadConfig(configPath);
const launchers = loadLaunchers(cfg, configPath);
// The checkout this agent runs from: its skills/csr-report is what the install command links.
const repoDir = fileURLToPath(new URL("../../", import.meta.url)).replace(/\/$/, "");
for (const line of reportSkillWarnings(launchers, homedir(), repoDir, (folder) => folderHasReportSkill(folder))) {
  console.log(`${new Date().toISOString()} ${line}`);
}
const hcPath = cfg.hcPath ?? join(homedir(), ".local", "bin", "herdr-core");
if (!existsSync(hcPath)) fatal(`herdr-core not found at ${hcPath}`);

const agent = new Agent({
  config: cfg,
  hc: createHc(execRunner(hcPath)),
  attacher: createAttacher(() => spawnConnect(hcPath)),
  connect: (url, headers) => new WebSocket(url, { headers } as unknown as string[]) as unknown as WsLike,
  startEvents: () => eventsFromChild(spawnEvents(hcPath)),
  issues: { tool: createTool(execProcessRunner()) },
  launchers,
  reportSkill: (l) => {
    const folder = reportSkillFolder(l, homedir());
    return folder === undefined || folderHasReportSkill(folder);
  },
  // Sessions of other accounts (launchers with configDir) keep their recaps and reports.
  recap: createRecapReader(homedir(), undefined, launchers.launchers.flatMap((l) => (l.configDir === undefined ? [] : [l.configDir]))),
  posted: createPostedStore(join(homedir(), ".config", "claude-session-remote", "posted-reports.json"), (msg) => console.log(`${new Date().toISOString()} ${msg}`)),
  dirs: nodeDirs(homedir()),
});
agent.start();

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    agent.stop();
    setTimeout(() => process.exit(0), 200);
  });
}
