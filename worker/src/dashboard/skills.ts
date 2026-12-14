// Skill hints for the prompt box: DOM-free logic for the `/` suggestion list and the skill panel.
// The list comes from the host agent's `skills` action; main.ts only wires events and rendering.

import type { SkillEntry, SkillSource, SkillsData } from "../../../shared/protocol.ts";

/** Most suggestions shown under the prompt box. */
export const MAX_SUGGESTIONS = 8;

const SOURCES: readonly SkillSource[] = ["project", "personal", "plugin"];
const SOURCE_LABEL: Record<SkillSource, string> = {
  project: "專案",
  personal: "個人",
  plugin: "Plugin",
};

const isStr = (v: unknown): v is string => typeof v === "string";
const isStrOrNull = (v: unknown) => v === null || typeof v === "string";

function isEntry(v: unknown): v is SkillEntry {
  if (typeof v !== "object" || v === null) return false;
  const e = v as Record<string, unknown>;
  return (
    isStr(e.name) &&
    isStrOrNull(e.description ?? null) &&
    isStrOrNull(e.argumentHint ?? null) &&
    (SOURCES as readonly unknown[]).includes(e.source) &&
    (e.kind === "skill" || e.kind === "command")
  );
}

/** The `skills` result data when it has the agent's shape, else undefined. */
export function asSkillsData(v: unknown): SkillsData | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const d = v as Record<string, unknown>;
  if (!isStr(d.dir) || typeof d.truncated !== "boolean" || !Array.isArray(d.skills) || !d.skills.every(isEntry)) return undefined;
  return v as SkillsData;
}

/** The name typed so far when the text is `/` plus non-whitespace and the caret is at its end; else null. */
export function slashQuery(text: string, caret: number): string | null {
  if (caret !== text.length) return null;
  const m = /^\/(\S*)$/.exec(text);
  return m ? m[1]! : null;
}

/** Names starting with the query (case-insensitive) first, then names only containing it; result order kept in each part. */
export function matchSkills(list: readonly SkillEntry[], query: string, limit: number): SkillEntry[] {
  const q = query.toLowerCase();
  const starts: SkillEntry[] = [];
  const contains: SkillEntry[] = [];
  for (const s of list) {
    const n = s.name.toLowerCase();
    if (n.startsWith(q)) starts.push(s);
    else if (n.includes(q)) contains.push(s);
  }
  return [...starts, ...contains].slice(0, limit);
}

/** What the prompt box holds after picking a skill. */
export function fillPrompt(name: string): string {
  return `/${name} `;
}

export type SuggestAction = { kind: "move"; index: number } | { kind: "fill"; index: number } | { kind: "close" } | { kind: "pass" };

/** What a key does while the suggestion list shows `count` entries with `highlight` selected (-1 for none). */
export function suggestKey(state: { count: number; highlight: number }, key: string): SuggestAction {
  const { count, highlight } = state;
  if (key === "Escape") return { kind: "close" };
  if (count === 0) return { kind: "pass" };
  if (key === "ArrowDown") return { kind: "move", index: (highlight + 1) % count };
  if (key === "ArrowUp") return { kind: "move", index: (highlight - 1 + count) % count };
  if ((key === "Enter" || key === "Tab") && highlight >= 0 && highlight < count) return { kind: "fill", index: highlight };
  return { kind: "pass" };
}

export interface SkillGroup {
  source: SkillSource;
  label: string;
  entries: SkillEntry[];
}

/** Entries whose name or description contains `filter` (case-insensitive), grouped by source; empty groups dropped. */
export function groupBySource(list: readonly SkillEntry[], filter: string): SkillGroup[] {
  const f = filter.trim().toLowerCase();
  const keep = (s: SkillEntry) => !f || s.name.toLowerCase().includes(f) || (s.description ?? "").toLowerCase().includes(f);
  return SOURCES.map((source) => ({
    source,
    label: SOURCE_LABEL[source],
    entries: list.filter((s) => s.source === source && keep(s)),
  })).filter((g) => g.entries.length > 0);
}

export interface SkillsCache {
  /** The cached result for a session, or one request shared by every caller until it settles. */
  get(host: string, address: string): Promise<SkillsData>;
  /** Request again and replace the cached result. */
  refresh(host: string, address: string): Promise<SkillsData>;
  /** The settled result, if any, without requesting. */
  peek(host: string, address: string): SkillsData | undefined;
}

/** Per-session (host + address) cache of `skills` results for the page's life; failures are not cached. */
export function createSkillsCache(fetch: (host: string, address: string) => Promise<SkillsData>): SkillsCache {
  const pending = new Map<string, Promise<SkillsData>>();
  const done = new Map<string, SkillsData>();
  const key = (host: string, address: string) => `${host}\u0000${address}`;
  const load = (host: string, address: string) => {
    const k = key(host, address);
    const p = fetch(host, address).then(
      (d) => {
        if (pending.get(k) === p) {
          done.set(k, d);
          pending.delete(k);
        }
        return d;
      },
      (err: unknown) => {
        if (pending.get(k) === p) pending.delete(k);
        throw err;
      },
    );
    pending.set(k, p);
    return p;
  };
  return {
    get(host, address) {
      const k = key(host, address);
      const d = done.get(k);
      if (d) return Promise.resolve(d);
      return pending.get(k) ?? load(host, address);
    },
    refresh(host, address) {
      done.delete(key(host, address));
      return load(host, address);
    },
    peek: (host, address) => done.get(key(host, address)),
  };
}
