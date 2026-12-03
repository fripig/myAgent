// Spectra view logic, kept free of the DOM so it can be tested with `node --test`.
// Ported from the Herdr app mod `spectra-viewer` (mods/spectra-viewer/logic.js).

import { SPECTRA_GROUPS, type SpectraChange, type SpectraData, type SpectraGroup, type SpectraProgress } from "../../../shared/protocol.ts";

export const SPECTRA_COMMANDS = ["discuss", "apply", "ingest", "archive", "commit"] as const;
export type SpectraCommand = (typeof SPECTRA_COMMANDS)[number];

export const SPECTRA_SORTS = ["modified", "created", "name"] as const;
export type SpectraSort = (typeof SPECTRA_SORTS)[number];

export const SORT_LABELS: Record<SpectraSort, string> = { modified: "修改時間", created: "建立時間", name: "名稱" };
export const GROUP_LABELS: Record<SpectraGroup, string> = { active: "進行中", parked: "暫存", archived: "已封存" };

// ---------- result shape ----------

const isStr = (v: unknown): v is string => typeof v === "string";
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function isChange(v: unknown): v is SpectraChange {
  if (typeof v !== "object" || v === null) return false;
  const c = v as Record<string, unknown>;
  const p = c.progress as Record<string, unknown> | null | undefined;
  const progressOk = p === null || (typeof p === "object" && p !== undefined && isNum(p.complete) && isNum(p.total));
  return (
    isStr(c.name) &&
    progressOk &&
    (c.proposer === null || isStr(c.proposer)) &&
    (c.createdAt === null || isStr(c.createdAt)) &&
    (c.modifiedAt === null || isNum(c.modifiedAt)) &&
    Array.isArray(c.docs) &&
    c.docs.every(isStr)
  );
}

/** The `data` of a `spectra` result when it has the agent's shape, else undefined. */
export function asSpectraData(v: unknown): SpectraData | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const d = v as Record<string, unknown>;
  if (!isStr(d.root) || !isStr(d.specDir) || typeof d.truncated !== "boolean") return undefined;
  for (const g of SPECTRA_GROUPS) if (!Array.isArray(d[g]) || !(d[g] as unknown[]).every(isChange)) return undefined;
  return v as SpectraData;
}

/** `Spectra · myAgent`: the repository root's last path segment. */
export function spectraHeader(d: Pick<SpectraData, "root">): string {
  return `Spectra · ${d.root.split("/").filter(Boolean).at(-1) ?? d.root}`;
}

// ---------- list ----------

const byName = (a: SpectraChange, b: SpectraChange) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.name.localeCompare(b.name);

/** modified and created newest first, name ascending ignoring case; changes without the key last, by name. */
export function sortChanges(list: readonly SpectraChange[], key: SpectraSort): SpectraChange[] {
  if (key === "name") return [...list].sort(byName);
  const value = (c: SpectraChange): string | number | null => (key === "modified" ? c.modifiedAt : c.createdAt);
  return [...list].sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    if (va === null || vb === null) return va === vb ? byName(a, b) : va === null ? 1 : -1;
    return va < vb ? 1 : va > vb ? -1 : byName(a, b);
  });
}

/** Case-insensitive name substring, and one proposer when given. */
export function filterChanges(list: readonly SpectraChange[], text: string, proposer: string | null): SpectraChange[] {
  const q = text.trim().toLowerCase();
  return list.filter((c) => (q === "" || c.name.toLowerCase().includes(q)) && (proposer === null || c.proposer === proposer));
}

/** Distinct proposers across all groups, sorted. */
export function proposersOf(d: SpectraData): string[] {
  const set = new Set<string>();
  for (const g of SPECTRA_GROUPS) for (const c of d[g]) if (c.proposer) set.add(c.proposer);
  return [...set].sort((a, b) => a.localeCompare(b));
}

export type ProgressStatus = "draft" | "notStarted" | "inProgress" | "complete";

export function progressStatus(p: SpectraProgress | null): ProgressStatus {
  if (!p || p.total === 0) return "draft";
  if (p.complete === 0) return "notStarted";
  return p.complete >= p.total ? "complete" : "inProgress";
}

export function progressLabel(p: SpectraProgress | null): string {
  return p && p.total > 0 ? `${p.complete}/${p.total}` : "—";
}

/** `▾ 進行中（2/3）` while a filter hides some, `▸ 已封存（2）` otherwise. */
export function groupHeader(group: SpectraGroup, collapsed: boolean, shown: number, total: number, filtering: boolean): string {
  const count = filtering && shown !== total ? `${shown}/${total}` : `${total}`;
  return `${collapsed ? "▸" : "▾"} ${GROUP_LABELS[group]}（${count}）`;
}

/** YYYY-MM-DD shown beside a change for the active sort (modification date for name sorting). */
export function dateLabel(c: SpectraChange, key: SpectraSort): string {
  if (key === "created") return c.createdAt ?? "";
  if (c.modifiedAt === null) return "";
  const d = new Date(c.modifiedAt);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function commandText(command: SpectraCommand | string, name: string): string {
  return `/spectra-${command} ${name}`;
}

/** The `text` of a `spectra-doc` command. */
export function docRef(group: SpectraGroup, name: string, path: string): string {
  return `${group}/${name}/${path}`;
}

// ---------- preferences ----------

export const SPECTRA_PREFS_KEY = "csr.spectra";

export interface SpectraPrefs {
  sort: SpectraSort;
  collapsed: SpectraGroup[];
}

const DEFAULT_PREFS: SpectraPrefs = { sort: "modified", collapsed: ["archived"] };

export function parseSpectraPrefs(text: string | null): SpectraPrefs {
  let o: unknown;
  try {
    o = text === null ? null : JSON.parse(text);
  } catch {
    o = null;
  }
  if (typeof o !== "object" || o === null || (o as { v?: unknown }).v !== 1) return { ...DEFAULT_PREFS, collapsed: [...DEFAULT_PREFS.collapsed] };
  const r = o as Record<string, unknown>;
  return {
    sort: (SPECTRA_SORTS as readonly unknown[]).includes(r.sort) ? (r.sort as SpectraSort) : DEFAULT_PREFS.sort,
    collapsed: Array.isArray(r.collapsed) ? SPECTRA_GROUPS.filter((g) => (r.collapsed as unknown[]).includes(g)) : [...DEFAULT_PREFS.collapsed],
  };
}

export function serializeSpectraPrefs(p: SpectraPrefs): string {
  return JSON.stringify({ v: 1, sort: p.sort, collapsed: p.collapsed });
}

// ---------- Markdown ----------

export interface Span {
  kind: "text" | "bold" | "code";
  text: string;
}

export type Block =
  | { kind: "heading"; level: number; spans: Span[] }
  | { kind: "paragraph"; spans: Span[] }
  | { kind: "item"; checked: boolean | null; depth: number; spans: Span[] }
  | { kind: "code"; lines: string[] }
  | { kind: "rule" };

// A link's URL may hold one level of parentheses, as in `[x](https://a/b_(c))`.
const INLINE = /`([^`]+)`|\*\*(.+?)\*\*|\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g;

/** Inline `code`, **bold** and links (kept as their text); everything else is plain text. */
export function parseInline(text: string): Span[] {
  const spans: Span[] = [];
  const push = (kind: Span["kind"], t: string) => {
    if (t === "") return;
    const last = spans.at(-1);
    if (kind === "text" && last?.kind === "text") last.text += t;
    else spans.push({ kind, text: t });
  };
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    push("text", text.slice(at, m.index));
    if (m[1] !== undefined) push("code", m[1]);
    else if (m[2] !== undefined) push("bold", m[2]);
    else push("text", m[3] ?? "");
    at = m.index + m[0].length;
  }
  push("text", text.slice(at));
  return spans;
}

const FENCE = /^\s*(`{3,}|~{3,})/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;

/** Markdown as blocks for the document reader; no HTML is ever produced. */
export function parseMarkdown(text: string): Block[] {
  const blocks: Block[] = [];
  const lines = text.split(/\r?\n/);
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ kind: "paragraph", spans: parseInline(para.join(" ")) });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const ch = fence[1]![0]!;
      const code: string[] = [];
      for (i++; i < lines.length; i++) {
        const close = FENCE.exec(lines[i]!);
        if (close && close[1]![0] === ch) break;
        code.push(lines[i]!);
      }
      blocks.push({ kind: "code", lines: code });
      continue;
    }
    if (line.trim() === "") {
      flush();
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      flush();
      blocks.push({ kind: "heading", level: h[1]!.length, spans: parseInline(h[2]!.trim()) });
      continue;
    }
    if (RULE.test(line)) {
      flush();
      blocks.push({ kind: "rule" });
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      flush();
      const box = item[2];
      blocks.push({
        kind: "item",
        checked: box === undefined ? null : box !== " ",
        depth: Math.floor(item[1]!.replace(/\t/g, "  ").length / 2),
        spans: parseInline(item[3]!),
      });
      continue;
    }
    if (line.trimStart().startsWith("|")) {
      flush();
      blocks.push({ kind: "paragraph", spans: parseInline(line.trim()) });
      continue;
    }
    para.push(line.trim());
  }
  flush();
  return blocks;
}
