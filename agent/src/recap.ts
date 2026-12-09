// Finds the latest recap Claude Code wrote for the session running under a given pid.
//
// Claude Code keeps `~/.claude/sessions/<pid>.json` (with the `sessionId`) for every running
// session, and writes a transcript line `{"type":"system","subtype":"away_summary",...}` when the
// owner returns after being away. Neither file is a documented interface: every failure here
// means "no recap", never an error.

import { open, readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { LIMITS } from "../../shared/protocol.ts";

/** Bytes read per step while scanning a transcript backwards. */
export const RECAP_CHUNK_BYTES = 256 * 1024;
/** Most bytes scanned from the end of a transcript (measured: the furthest live recap sat 2.93 MB back, 2026-12-09). */
export const RECAP_SCAN_BYTES = 4 * 1024 * 1024;

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SUFFIX = " (turn off recaps in /config)";
const MARKER = Buffer.from('"away_summary"');
// C0 and C1 control characters, DEL included.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

export interface Recap {
  recap: string;
  recapAt: number;
}

export interface RecapFs {
  readFile(path: string): Promise<string>;
  readdir(path: string): Promise<string[]>;
  stat(path: string): Promise<{ size: number; mtimeMs: number }>;
  readRange(path: string, start: number, length: number): Promise<Buffer>;
}

export const nodeRecapFs: RecapFs = {
  readFile: (path) => readFile(path, "utf8"),
  readdir: (path) => readdir(path),
  stat: async (path) => {
    const s = await stat(path);
    return { size: s.size, mtimeMs: s.mtimeMs };
  },
  readRange: async (path, start, length) => {
    const fh = await open(path, "r");
    try {
      const buf = Buffer.alloc(length);
      const { bytesRead } = await fh.read(buf, 0, length, start);
      return buf.subarray(0, bytesRead);
    } finally {
      await fh.close();
    }
  },
};

/** The recap text as shown: one trailing opt-out hint removed, control characters dropped, trimmed, cut to the limit. */
export function cleanRecap(content: string): string | undefined {
  let s = content.endsWith(SUFFIX) ? content.slice(0, -SUFFIX.length) : content;
  s = s.replace(CONTROL, "").trim();
  const chars = Array.from(s);
  if (chars.length > LIMITS.maxRecapChars) s = chars.slice(0, LIMITS.maxRecapChars - 1).join("") + "…";
  return s === "" ? undefined : s;
}

/** The recap a transcript line carries, if it is a usable `away_summary` entry. */
function parseLine(line: Buffer): Recap | undefined {
  if (line.indexOf(MARKER) < 0) return undefined;
  let v: unknown;
  try {
    v = JSON.parse(line.toString("utf8"));
  } catch {
    return undefined;
  }
  if (!v || typeof v !== "object") return undefined;
  const e = v as { type?: unknown; subtype?: unknown; content?: unknown; timestamp?: unknown };
  if (e.type !== "system" || e.subtype !== "away_summary") return undefined;
  if (typeof e.content !== "string" || e.content === "" || typeof e.timestamp !== "string") return undefined;
  const recapAt = Date.parse(e.timestamp);
  if (!Number.isFinite(recapAt)) return undefined;
  const recap = cleanRecap(e.content);
  return recap === undefined ? undefined : { recap, recapAt };
}

interface Scan {
  /** The last usable recap found, and the file offset where its line starts. */
  found?: { recap: Recap; at: number };
  /** Offset just after the last newline in the file (where the next line starts), or -1 when not known. */
  tailStart: number;
}

/**
 * Scan backwards, chunk by chunk, from the end of the file down to `lineStart` (an offset where a line
 * starts) but never more than `RECAP_SCAN_BYTES`, for the last usable recap. A line cut by the byte
 * limit is skipped.
 */
async function scanTail(fs: RecapFs, path: string, size: number, lineStart: number): Promise<Scan> {
  const floor = Math.max(lineStart, size - RECAP_SCAN_BYTES);
  let tailStart = -1;
  let pos = size;
  // Bytes after `pos` that belong to a line whose start has not been read yet.
  let carry = Buffer.alloc(0);
  while (pos > floor) {
    const len = Math.min(RECAP_CHUNK_BYTES, pos - floor);
    pos -= len;
    const buf = Buffer.concat([await fs.readRange(path, pos, len), carry]);
    let end = buf.length;
    for (let nl = buf.lastIndexOf(0x0a, end - 1); nl >= 0; nl = buf.lastIndexOf(0x0a, end - 1)) {
      if (tailStart < 0) tailStart = pos + nl + 1;
      const recap = parseLine(buf.subarray(nl + 1, end));
      if (recap) return { found: { recap, at: pos + nl + 1 }, tailStart };
      end = nl;
      if (end === 0) break;
    }
    carry = buf.subarray(0, end);
  }
  // Without a newline in the scanned bytes, the next line starts at `floor` only if a line starts there.
  if (tailStart < 0 && floor === lineStart) tailStart = floor;
  if (floor !== lineStart) return { tailStart };
  const recap = parseLine(carry);
  return recap ? { found: { recap, at: floor }, tailStart } : { tailStart };
}

export interface RecapReader {
  read(pid: number): Promise<Recap | undefined>;
  /** Whether Claude Code's session file for `pid` exists (false once that Claude Code exits). */
  hasSession(pid: number): Promise<boolean>;
}

export function createRecapReader(home: string, fs: RecapFs = nodeRecapFs): RecapReader {
  const claude = join(home, ".claude");
  const projects = join(claude, "projects");
  const transcripts = new Map<string, string>();
  const results = new Map<string, { size: number; mtimeMs: number; found?: { recap: Recap; at: number }; tailStart: number }>();

  async function transcriptOf(sessionId: string): Promise<string | undefined> {
    const known = transcripts.get(sessionId);
    if (known !== undefined) {
      try {
        await fs.stat(known);
        return known;
      } catch {
        transcripts.delete(sessionId);
      }
    }
    for (const dir of await fs.readdir(projects)) {
      const path = join(projects, dir, `${sessionId}.jsonl`);
      try {
        await fs.stat(path);
      } catch {
        continue;
      }
      transcripts.set(sessionId, path);
      return path;
    }
    return undefined;
  }

  const sessionFile = (pid: number) => join(claude, "sessions", `${pid}.json`);
  const validPid = (pid: number) => Number.isInteger(pid) && pid > 0;

  return {
    async hasSession(pid) {
      if (!validPid(pid)) return false;
      try {
        await fs.stat(sessionFile(pid));
        return true;
      } catch {
        return false;
      }
    },
    async read(pid) {
      if (!validPid(pid)) return undefined;
      try {
        const session = JSON.parse(await fs.readFile(sessionFile(pid))) as { sessionId?: unknown } | null;
        const sessionId = session?.sessionId;
        if (typeof sessionId !== "string" || !SESSION_ID.test(sessionId)) return undefined;
        const path = await transcriptOf(sessionId);
        if (path === undefined) return undefined;
        const { size, mtimeMs } = await fs.stat(path);
        const cached = results.get(path);
        if (cached && cached.size === size && cached.mtimeMs === mtimeMs) return cached.found?.recap;
        // Transcripts only grow: when this one grew from a known line start, read only the new lines.
        const grown = cached !== undefined && size > cached.size && cached.tailStart >= 0 && size - cached.tailStart <= RECAP_SCAN_BYTES;
        const scan = await scanTail(fs, path, size, grown ? cached.tailStart : 0);
        const earlier = grown && cached.found && size - cached.found.at <= RECAP_SCAN_BYTES ? cached.found : undefined;
        const found = scan.found ?? earlier;
        results.set(path, { size, mtimeMs, found, tailStart: scan.tailStart });
        return found?.recap;
      } catch {
        return undefined;
      }
    },
  };
}
