// The `skills` action: the skills and slash commands a session's Claude Code can invoke, read
// from the fixed places Claude Code looks in — project and personal `.claude/skills` and
// `.claude/commands`, then enabled plugins. Only three front-matter values of each file leave the
// host (name, description, argument hint); file bodies are never returned. Every unreadable file
// or folder is skipped, never an error.

import { open, readdir, readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { LIMITS, type SkillEntry, type SkillSource, type SkillsData } from "../../shared/protocol.ts";

export interface SkillsFs {
  /** Entry names in a folder; [] when it cannot be read. */
  readdir(path: string): Promise<string[]>;
  /** Kind of the path after following symbolic links; null when missing. */
  kind(path: string): Promise<"file" | "dir" | null>;
  /** The first `bytes` bytes of a file as UTF-8; undefined when unreadable. */
  readHead(path: string, bytes: number): Promise<string | undefined>;
  /** A whole small file as UTF-8 (settings, plugin registry); undefined when unreadable. */
  readFile(path: string): Promise<string | undefined>;
}

export const nodeSkillsFs: SkillsFs = {
  readdir: (path) => readdir(path).catch(() => []),
  kind: async (path) => {
    try {
      const s = await stat(path);
      return s.isDirectory() ? "dir" : s.isFile() ? "file" : null;
    } catch {
      return null;
    }
  },
  readHead: async (path, bytes) => {
    try {
      const fh = await open(path, "r");
      try {
        const buf = Buffer.alloc(bytes);
        const { bytesRead } = await fh.read(buf, 0, bytes, 0);
        return buf.subarray(0, bytesRead).toString("utf8");
      } finally {
        await fh.close();
      }
    } catch {
      return undefined;
    }
  },
  readFile: (path) => readFile(path, "utf8").catch(() => undefined),
};

// C0 and C1 control characters, DEL included.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
const KEY_LINE = /^([A-Za-z0-9_-]+):[ \t]*(.*)$/;

function unquote(v: string): string {
  const t = v.trim();
  if (t.length >= 2 && (t[0] === '"' || t[0] === "'") && t[t.length - 1] === t[0]) return t.slice(1, -1);
  return t;
}

/**
 * Top-level `key: value` pairs of a `---` front-matter block. Quotes are removed and block scalars
 * (`>` or `|`, with optional chomping indicator) are joined with single spaces. {} without a block.
 */
export function parseFrontMatter(text: string): Record<string, string> {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return {};
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  if (end < 0) return {};
  const out: Record<string, string> = {};
  for (let i = 1; i < end; i++) {
    const m = KEY_LINE.exec(lines[i]!);
    if (!m) continue;
    const value = m[2]!.trim();
    if (/^[>|][+-]?$/.test(value)) {
      const parts: string[] = [];
      while (i + 1 < end && (/^\s/.test(lines[i + 1]!) || lines[i + 1]!.trim() === "")) {
        i++;
        const t = lines[i]!.trim();
        if (t) parts.push(t);
      }
      out[m[1]!] = parts.join(" ");
    } else {
      out[m[1]!] = unquote(value);
    }
  }
  return out;
}

function clip(v: string | undefined): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(CONTROL, "").trim();
  if (!s) return null;
  return Array.from(s).slice(0, LIMITS.skillDescriptionMaxChars).join("");
}

/** One scanned folder: its skills or commands, with the source and an optional plugin prefix. */
interface Place {
  path: string;
  kind: "skill" | "command";
  source: SkillSource;
  prefix: string;
}

const visible = (name: string) => !name.startsWith(".");

async function entry(fs: SkillsFs, file: string, fallback: string, place: Place): Promise<SkillEntry | null> {
  const head = await fs.readHead(file, LIMITS.skillHeadBytes);
  if (head === undefined) return null;
  const meta = parseFrontMatter(head);
  if (meta["user-invocable"]?.toLowerCase() === "false") return null;
  const own = meta.name?.trim();
  return {
    name: place.prefix + (own ? own : fallback),
    description: clip(meta.description),
    argumentHint: clip(meta["argument-hint"]),
    source: place.source,
    kind: place.kind,
  };
}

async function scan(fs: SkillsFs, place: Place): Promise<SkillEntry[]> {
  const found: SkillEntry[] = [];
  const names = (await fs.readdir(place.path)).filter(visible).sort();
  for (const name of names) {
    const path = join(place.path, name);
    if (place.kind === "skill") {
      if ((await fs.kind(path)) !== "dir") continue;
      const file = join(path, "SKILL.md");
      if ((await fs.kind(file)) !== "file") continue;
      const e = await entry(fs, file, name, place);
      if (e) found.push(e);
      continue;
    }
    const k = await fs.kind(path);
    if (k === "file" && name.endsWith(".md")) {
      const e = await entry(fs, path, basename(name, ".md"), place);
      if (e) found.push(e);
    } else if (k === "dir") {
      for (const sub of (await fs.readdir(path)).filter(visible).sort()) {
        const file = join(path, sub);
        if (!sub.endsWith(".md") || (await fs.kind(file)) !== "file") continue;
        const e = await entry(fs, file, basename(sub, ".md"), place);
        if (e) found.push(e);
      }
    }
  }
  return found;
}

function parseJson(text: string | undefined): unknown {
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Install paths of the enabled plugins, by plugin key, in key order. */
async function enabledPlugins(fs: SkillsFs, dir: string, home: string): Promise<{ key: string; path: string }[]> {
  const enabled = new Map<string, boolean>();
  for (const file of [join(home, ".claude/settings.json"), join(dir, ".claude/settings.json"), join(dir, ".claude/settings.local.json")]) {
    const s = parseJson(await fs.readFile(file));
    if (!isRecord(s) || !isRecord(s.enabledPlugins)) continue;
    for (const [k, v] of Object.entries(s.enabledPlugins)) if (typeof v === "boolean") enabled.set(k, v);
  }
  const reg = parseJson(await fs.readFile(join(home, ".claude/plugins/installed_plugins.json")));
  if (!isRecord(reg) || !isRecord(reg.plugins)) return [];
  const out: { key: string; path: string }[] = [];
  for (const key of Object.keys(reg.plugins).sort()) {
    if (enabled.get(key) !== true) continue;
    const installs = reg.plugins[key];
    if (!Array.isArray(installs)) continue;
    const install = installs.find(
      (i) => isRecord(i) && typeof i.installPath === "string" && i.installPath !== "" && (i.scope !== "project" || i.projectPath === dir),
    ) as { installPath: string } | undefined;
    if (install) out.push({ key, path: install.installPath });
  }
  return out;
}

const SOURCE_ORDER: Record<SkillSource, number> = { project: 0, personal: 1, plugin: 2 };

/** The skills and slash commands Claude Code offers in `dir` for a user whose home is `home`. */
export async function listSkills(dir: string, home: string, fs: SkillsFs = nodeSkillsFs): Promise<SkillsData> {
  const places: Place[] = [
    { path: join(dir, ".claude/skills"), kind: "skill", source: "project", prefix: "" },
    { path: join(dir, ".claude/commands"), kind: "command", source: "project", prefix: "" },
    { path: join(home, ".claude/skills"), kind: "skill", source: "personal", prefix: "" },
    { path: join(home, ".claude/commands"), kind: "command", source: "personal", prefix: "" },
  ];
  for (const p of await enabledPlugins(fs, dir, home)) {
    const prefix = `${p.key.split("@")[0]}:`;
    places.push({ path: join(p.path, "skills"), kind: "skill", source: "plugin", prefix });
    places.push({ path: join(p.path, "commands"), kind: "command", source: "plugin", prefix });
  }
  const seen = new Set<string>();
  const all: SkillEntry[] = [];
  for (const place of places) {
    for (const e of await scan(fs, place)) {
      if (seen.has(e.name)) continue;
      seen.add(e.name);
      all.push(e);
    }
  }
  all.sort((a, b) => SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source] || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const skills = all.slice(0, LIMITS.maxSkills);
  return { dir, skills, truncated: all.length > skills.length };
}
