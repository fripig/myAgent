// The `spectra` and `spectra-doc` actions: a read-only view of a session repository's Spectra
// changes. Besides the two fixed `git rev-parse` steps (run through the issues tool runner), the
// only files read are `<root>/.spectra.yaml`, and `tasks.md`, `.openspec.yaml` and Markdown files
// inside the active, parked and archived changes folders. Ported from the Herdr app mod
// `spectra-viewer` (mods/spectra-viewer/logic.js).

import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import { join, posix } from "node:path";
import { LIMITS, type SpectraChange, type SpectraData, type SpectraDoc, type SpectraGroup, type SpectraProgress, type SpectraWarning } from "../../shared/protocol.ts";
import { TOOL_STEPS, type Tool } from "./issues.ts";

export const DEFAULT_SPEC_DIR = "openspec";

// ---------- .spectra.yaml ----------

/**
 * The value of a top-level `key:` plain scalar: quotes and a trailing ` # comment` removed.
 * undefined when the key is absent, null when present but not a plain scalar.
 */
export function yamlScalar(text: string | undefined, key: string): string | null | undefined {
  if (typeof text !== "string") return undefined;
  const prefix = `${key}:`;
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith(prefix)) continue;
    let v = line.slice(prefix.length).trim();
    if (v.startsWith('"') || v.startsWith("'")) {
      const end = v.indexOf(v[0]!, 1);
      return end > 0 ? v.slice(1, end) : null;
    }
    v = v.replace(/\s+#.*$/, "").trim();
    if (v === "") return "";
    if (v === "|" || v === ">" || v.startsWith("|") || v.startsWith(">") || v.startsWith("[") || v.startsWith("{")) return null;
    return v;
  }
  return undefined;
}

/**
 * Where a project's specs live, as Spectra decides it: `spec_dir` of `.spectra.yaml` (text undefined
 * when the file is missing), else `openspec`. Never looks at which folders exist. `specDir` is
 * relative to root.
 */
export function resolveSpecDir(root: string, configText: string | undefined): { specDir: string; warning?: SpectraWarning } {
  const refuse = (warning: SpectraWarning) => ({ specDir: DEFAULT_SPEC_DIR, warning });
  const value = yamlScalar(configText, "spec_dir");
  if (value === undefined) return { specDir: DEFAULT_SPEC_DIR };
  if (value === null) return refuse("notString");
  const v = value.trim();
  if (v === "") return refuse("empty");
  if (v.startsWith("/")) return refuse("outside");
  const base = posix.normalize(root);
  const resolved = posix.join(base, v);
  if (resolved !== base && !resolved.startsWith(base.endsWith("/") ? base : base + "/")) return refuse("outside");
  return { specDir: posix.relative(base, resolved) || "." };
}

// ---------- tasks.md and .openspec.yaml ----------

const CHECKBOX = /^[-*+]\s+\[(.)\]/;
const FENCE = /^(`{3,}|~{3,})/;

/** Checked and total checkboxes outside fenced code; null when none count. */
export function parseTaskProgress(text: string | undefined): SpectraProgress | null {
  if (typeof text !== "string") return null;
  let total = 0;
  let complete = 0;
  let fence: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimStart();
    const f = FENCE.exec(line);
    if (f) {
      if (fence === null) fence = f[1]![0]!;
      else if (f[1]![0] === fence) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const m = CHECKBOX.exec(line);
    if (!m) continue;
    if (m[1] === " ") total += 1;
    else if (m[1] === "x" || m[1] === "X") {
      total += 1;
      complete += 1;
    }
  }
  return total === 0 ? null : { complete, total };
}

/** "2026-11-23" from `2026-11-23` or `2026-11-23T10:00:00Z`. */
export function parseCreatedAt(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const m = /^(\d{4}-\d{2}-\d{2})(T|$)/.exec(value.trim());
  return m ? m[1]! : null;
}

/** The name part of `Name <mail@x>`. */
export function parseProposer(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const lt = value.indexOf("<");
  const name = (lt >= 0 ? value.slice(0, lt) : value).trim();
  return name || null;
}

const FIRST_DOCS = ["proposal.md", "design.md", "tasks.md"];

function docRank(path: string): number {
  const i = FIRST_DOCS.indexOf(path);
  if (i >= 0) return i;
  return path.startsWith("specs/") ? FIRST_DOCS.length : FIRST_DOCS.length + 1;
}

/** proposal.md, design.md, tasks.md, then specs/…, then the rest, each part alphabetical. */
export function sortDocs(paths: string[]): string[] {
  return [...paths].sort((a, b) => docRank(a) - docRank(b) || (a < b ? -1 : a > b ? 1 : 0));
}

// ---------- locating the folders ----------

/** Becomes `error: "spectra_failed"` with `detail`. */
export class SpectraFailure extends Error {
  readonly detail: string;
  constructor(detail: string) {
    super(`spectra failed: ${detail}`);
    this.detail = detail.slice(0, LIMITS.hcStderrChars);
  }
}

export interface SpectraPlace {
  root: string;
  specDir: string;
  warning?: SpectraWarning;
  /** Folder holding each group's change folders; parked is undefined without a git common dir. */
  bases: Record<SpectraGroup, string | undefined>;
}

async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return undefined;
  }
}

/** Root and common dir from the two fixed git steps, spec dir from `.spectra.yaml`. */
export async function locateSpectra(dir: string, tool: Tool): Promise<SpectraPlace> {
  const top = await tool(...TOOL_STEPS.root, dir);
  // Same wording as `issues` for a git that hangs or floods its output.
  if (top.timedOut) throw new SpectraFailure(`git timed out after ${LIMITS.toolTimeoutMs} ms`);
  if (top.overflow) throw new SpectraFailure(`git output exceeded ${LIMITS.toolMaxBytes} bytes`);
  const root = top.stdout.trim();
  if (top.code !== 0 || !root.startsWith("/")) throw new SpectraFailure("not a git repository");
  let common: string | undefined;
  try {
    const out = await tool(...TOOL_STEPS.commonDir, root);
    const value = out.stdout.trim();
    if (out.code === 0 && value.startsWith("/")) common = value;
  } catch {
    common = undefined;
  }
  const { specDir, warning } = resolveSpecDir(root, await readText(join(root, ".spectra.yaml")));
  const changes = join(root, specDir, "changes");
  const place: SpectraPlace = {
    root,
    specDir,
    bases: { active: changes, parked: common === undefined ? undefined : join(common, "spectra-app", "changes"), archived: join(changes, "archive") },
  };
  if (warning) place.warning = warning;
  return place;
}

// ---------- scanning ----------

/** Names of real (non-symlink) sub-folders, sorted; [] when the folder is missing. */
async function subfolders(base: string | undefined): Promise<string[]> {
  if (base === undefined) return [];
  try {
    return (await readdir(base, { withFileTypes: true }))
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return [];
    throw new SpectraFailure("spec directory unreadable");
  }
}

/** Every regular `.md` file under `dir` as [relative path, mtime ms]; symlinks are never followed. */
async function markdownFiles(dir: string, prefix = ""): Promise<[string, number][]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: [string, number][] = [];
  for (const e of entries) {
    const rel = prefix + e.name;
    if (e.isDirectory()) out.push(...(await markdownFiles(join(dir, e.name), rel + "/")));
    else if (e.isFile() && e.name.endsWith(".md")) {
      try {
        out.push([rel, Math.round((await lstat(join(dir, e.name))).mtimeMs)]);
      } catch {
        // vanished between readdir and lstat
      }
    }
  }
  return out;
}

/** A file's text when it is a regular file (not a symlink). */
async function regularText(path: string): Promise<string | undefined> {
  try {
    if (!(await lstat(path)).isFile()) return undefined;
  } catch {
    return undefined;
  }
  return readText(path);
}

async function readChange(base: string, name: string): Promise<{ change: SpectraChange; truncated: boolean }> {
  const dir = join(base, name);
  const files = await markdownFiles(dir);
  const meta = await regularText(join(dir, ".openspec.yaml"));
  const docs = sortDocs(files.map(([p]) => p));
  return {
    change: {
      name,
      progress: parseTaskProgress(await regularText(join(dir, "tasks.md"))),
      proposer: parseProposer(yamlScalar(meta, "created_by")),
      createdAt: parseCreatedAt(yamlScalar(meta, "created")),
      modifiedAt: files.length === 0 ? null : Math.max(...files.map(([, t]) => t)),
      docs: docs.slice(0, LIMITS.maxSpectraDocs),
    },
    truncated: docs.length > LIMITS.maxSpectraDocs,
  };
}

// ---------- one document ----------

// C0 and C1 control characters and DEL.
const REF_FORBIDDEN = /[\u0000-\u001F\u007F-\u009F\\]/;

/** `<group>/<change>/<file…>.md` split and checked, or undefined when refused. */
export function parseDocRef(ref: unknown): { group: SpectraGroup; change: string; file: string } | undefined {
  if (typeof ref !== "string" || ref.length > LIMITS.spectraDocRefMaxChars || REF_FORBIDDEN.test(ref)) return undefined;
  const parts = ref.split("/");
  if (parts.length < 3 || parts.some((p) => p === "" || p === "." || p === "..")) return undefined;
  const [group, change, ...rest] = parts as [string, string, ...string[]];
  if (group !== "active" && group !== "parked" && group !== "archived") return undefined;
  if (group === "active" && change === "archive") return undefined;
  const file = rest.join("/");
  if (!file.endsWith(".md")) return undefined;
  return { group, change, file };
}

/** The `spectra-doc` action: one Markdown file confined, after resolving symlinks, to its group's changes folder. */
export async function readSpectraDoc(dir: string, ref: unknown, tool: Tool): Promise<SpectraDoc> {
  const parsed = parseDocRef(ref);
  if (!parsed) throw new SpectraFailure("bad document reference");
  const base = (await locateSpectra(dir, tool)).bases[parsed.group];
  if (base === undefined) throw new SpectraFailure("document not found");
  let realBase: string;
  let realFile: string;
  try {
    realBase = await realpath(base);
    realFile = await realpath(join(base, parsed.change, parsed.file));
  } catch {
    throw new SpectraFailure("document not found");
  }
  if (!realFile.startsWith(realBase + "/")) throw new SpectraFailure("document outside changes folder");
  const info = await stat(realFile).catch(() => undefined);
  if (!info?.isFile()) throw new SpectraFailure("document not found");
  if (info.size > LIMITS.spectraDocMaxBytes) throw new SpectraFailure("document too large");
  let text: string;
  try {
    text = await readFile(realFile, "utf8");
  } catch {
    throw new SpectraFailure("document not found");
  }
  // The file may have grown between stat and read.
  if (Buffer.byteLength(text) > LIMITS.spectraDocMaxBytes) throw new SpectraFailure("document too large");
  return { ref: ref as string, text, modifiedAt: Math.round(info.mtimeMs) };
}

/** The `spectra` action for a session directory. Groups fill active, parked, archived, within the change cap. */
export async function listSpectra(dir: string, tool: Tool): Promise<SpectraData> {
  const place = await locateSpectra(dir, tool);
  const data: SpectraData = { root: place.root, specDir: place.specDir, truncated: false, active: [], parked: [], archived: [] };
  if (place.warning) data.warning = place.warning;
  let budget: number = LIMITS.maxSpectraChanges;
  for (const group of ["active", "parked", "archived"] as const) {
    const base = place.bases[group];
    let names = await subfolders(base);
    if (group === "active") names = names.filter((n) => n !== "archive");
    if (names.length > budget) {
      data.truncated = true;
      names = names.slice(0, budget);
    }
    budget -= names.length;
    for (const name of names) {
      const { change, truncated } = await readChange(base!, name);
      data[group].push(change);
      if (truncated) data.truncated = true;
    }
  }
  return data;
}
