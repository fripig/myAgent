// Finds the latest recap Claude Code wrote, and the latest session report Claude wrote (see
// report.ts), for the session running under a given pid, in one backwards scan of its transcript.
//
// Claude Code keeps `~/.claude/sessions/<pid>.json` (with the `sessionId`) for every running
// session, and writes a transcript line `{"type":"system","subtype":"away_summary",...}` when the
// owner returns after being away. Neither file is a documented interface: every failure here
// means "no recap", never an error.

import { open, readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { LIMITS } from "../../shared/protocol.ts";
import { parseReportLine, type ReportFound } from "./report.ts";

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

/** A Claude Code session name as shown: control characters dropped, trimmed, cut to the limit. */
export function cleanSessionName(name: string): string | undefined {
  let s = name.replace(CONTROL, "").trim();
  const chars = Array.from(s);
  if (chars.length > LIMITS.maxClaudeSessionNameChars) s = chars.slice(0, LIMITS.maxClaudeSessionNameChars - 1).join("") + "…";
  return s === "" ? undefined : s;
}

/** Session names worth showing: set by the owner or chosen by Claude Code; `derived` is only the folder name plus a suffix. */
const NAME_SOURCES = new Set(["user", "auto"]);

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

/** One kind of line the scan looks for: returns what the line says, or undefined when it is not that kind. */
type LineParser = (line: Buffer) => unknown;

/** Recaps first, then reports; `found` is indexed the same way. */
const PARSERS: LineParser[] = [parseLine, parseReportLine];
const RECAP = 0;
const REPORT = 1;

interface Hit {
  value: unknown;
  /** File offset where its line starts. */
  at: number;
}

interface Scan {
  /** For each parser, the last line it accepted. */
  found: (Hit | undefined)[];
  /** Offset just after the last newline in the file (where the next line starts), or -1 when not known. */
  tailStart: number;
}

/**
 * Scan backwards, chunk by chunk, from the end of the file down to `lineStart` (an offset where a line
 * starts) but never more than `RECAP_SCAN_BYTES`, for the last line each parser accepts. Stops early
 * once every parser has a line. A line cut by the byte limit is skipped.
 */
async function scanTail(fs: RecapFs, path: string, size: number, lineStart: number): Promise<Scan> {
  const floor = Math.max(lineStart, size - RECAP_SCAN_BYTES);
  const found: (Hit | undefined)[] = PARSERS.map(() => undefined);
  let missing = PARSERS.length;
  const take = (line: Buffer, at: number) => {
    PARSERS.forEach((parse, i) => {
      if (found[i] !== undefined) return;
      const value = parse(line);
      if (value === undefined) return;
      found[i] = { value, at };
      missing--;
    });
  };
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
      take(buf.subarray(nl + 1, end), pos + nl + 1);
      if (missing === 0) return { found, tailStart };
      end = nl;
      if (end === 0) break;
    }
    carry = buf.subarray(0, end);
  }
  // Without a newline in the scanned bytes, the next line starts at `floor` only if a line starts there.
  if (tailStart < 0 && floor === lineStart) tailStart = floor;
  if (floor === lineStart) take(carry, floor);
  return { found, tailStart };
}

/** Everything the transcript of one session says: its latest recap and its latest report. */
export interface TranscriptFacts {
  recap?: Recap;
  report?: ReportFound;
  /** Claude Code's own session name, from the session file (not the transcript). */
  sessionName?: string;
}

export interface RecapReader {
  read(pid: number): Promise<Recap | undefined>;
  /** The latest recap and report, from one scan of the transcript. */
  readAll(pid: number): Promise<TranscriptFacts>;
  /** Whether Claude Code's session file for `pid` exists (false once that Claude Code exits). */
  hasSession(pid: number): Promise<boolean>;
}

/**
 * `extraDirs`: Claude Code config folders of other accounts (launchers' `configDir`). A pid's session file is looked for
 * in `<home>/.claude` first, then in each of them; its transcript only under the folder that holds that file.
 */
export function createRecapReader(home: string, fs: RecapFs = nodeRecapFs, extraDirs: readonly string[] = []): RecapReader {
  const folders = [...new Set([join(home, ".claude"), ...extraDirs])];
  const transcripts = new Map<string, string>();
  const results = new Map<string, { size: number; mtimeMs: number; found: (Hit | undefined)[]; tailStart: number }>();

  async function transcriptOf(folder: string, sessionId: string): Promise<string | undefined> {
    const projects = join(folder, "projects");
    const key = `${folder}\0${sessionId}`;
    const known = transcripts.get(key);
    if (known !== undefined) {
      try {
        await fs.stat(known);
        return known;
      } catch {
        transcripts.delete(key);
      }
    }
    for (const dir of await fs.readdir(projects)) {
      const path = join(projects, dir, `${sessionId}.jsonl`);
      try {
        await fs.stat(path);
      } catch {
        continue;
      }
      transcripts.set(key, path);
      return path;
    }
    return undefined;
  }

  const sessionFile = (folder: string, pid: number) => join(folder, "sessions", `${pid}.json`);
  /** The first folder holding the pid's session file, with that file's text; undefined when none does. */
  async function sessionOf(pid: number): Promise<{ folder: string; text: string } | undefined> {
    for (const folder of folders) {
      try {
        return { folder, text: await fs.readFile(sessionFile(folder, pid)) };
      } catch {
        continue;
      }
    }
    return undefined;
  }
  const validPid = (pid: number) => Number.isInteger(pid) && pid > 0;
  const facts = (found: (Hit | undefined)[]): TranscriptFacts => {
    const out: TranscriptFacts = {};
    if (found[RECAP]) out.recap = found[RECAP].value as Recap;
    if (found[REPORT]) out.report = found[REPORT].value as ReportFound;
    return out;
  };

  async function readAll(pid: number): Promise<TranscriptFacts> {
    if (!validPid(pid)) return {};
    // The name comes from the session file read just now, so a rename shows even when the transcript is
    // unchanged, and it survives a failing transcript lookup.
    let name: string | undefined;
    const named = (out: TranscriptFacts): TranscriptFacts => (name === undefined ? out : { ...out, sessionName: name });
    try {
      const owner = await sessionOf(pid);
      if (!owner) return {};
      const session = JSON.parse(owner.text) as { sessionId?: unknown; name?: unknown; nameSource?: unknown } | null;
      if (typeof session?.name === "string" && NAME_SOURCES.has(session.nameSource as string)) name = cleanSessionName(session.name);
      const sessionId = session?.sessionId;
      if (typeof sessionId !== "string" || !SESSION_ID.test(sessionId)) return named({});
      const path = await transcriptOf(owner.folder, sessionId);
      if (path === undefined) return named({});
      const { size, mtimeMs } = await fs.stat(path);
      const cached = results.get(path);
      if (cached && cached.size === size && cached.mtimeMs === mtimeMs) return named(facts(cached.found));
      // Transcripts only grow: when this one grew from a known line start, read only the new lines.
      const grown = cached !== undefined && size > cached.size && cached.tailStart >= 0 && size - cached.tailStart <= RECAP_SCAN_BYTES;
      const scan = await scanTail(fs, path, size, grown ? cached.tailStart : 0);
      const found = scan.found.map((hit, i) => {
        if (hit) return hit;
        const earlier = grown ? cached.found[i] : undefined;
        return earlier && size - earlier.at <= RECAP_SCAN_BYTES ? earlier : undefined;
      });
      results.set(path, { size, mtimeMs, found, tailStart: scan.tailStart });
      return named(facts(found));
    } catch {
      return named({});
    }
  }

  return {
    async hasSession(pid) {
      if (!validPid(pid)) return false;
      for (const folder of folders) {
        try {
          await fs.stat(sessionFile(folder, pid));
          return true;
        } catch {
          continue;
        }
      }
      return false;
    },
    async read(pid) {
      return (await readAll(pid)).recap;
    },
    readAll,
  };
}
