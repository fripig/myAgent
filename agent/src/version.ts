// The agent's version: agent/package.json "version", bumped for each GitHub release (vX.Y.Z tags).
// main.ts logs it at start so agent/scripts/check-update.sh can tell which version is running.

import { readFileSync } from "node:fs";

export const AGENT_VERSION: string = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;

/** The log line check-update.sh looks for: `agent v<version> starting (pid <pid>)`. */
export function startupLine(version: string, pid: number): string {
  return `agent v${version} starting (pid ${pid})`;
}
