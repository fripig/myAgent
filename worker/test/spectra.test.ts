// Runs with `node --test worker/test/spectra.test.ts` (excluded from the Workers vitest pool).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  asSpectraData,
  commandText,
  docRef,
  filterChanges,
  groupHeader,
  parseMarkdown,
  parseSpectraPrefs,
  progressLabel,
  progressStatus,
  proposersOf,
  serializeSpectraPrefs,
  sortChanges,
  spectraHeader,
  SPECTRA_PREFS_KEY,
} from "../src/dashboard/spectra.ts";
import { clockTime } from "../src/dashboard/model.ts";
import type { SpectraChange, SpectraData } from "../../shared/protocol.ts";

test("更新於 time is HH:MM:SS on a 0–23 clock", () => {
  assert.equal(clockTime(new Date(2026, 11, 3, 0, 5, 0)), "00:05:00");
  assert.equal(clockTime(new Date(2026, 11, 3, 9, 7, 3)), "09:07:03");
  assert.equal(clockTime(new Date(2026, 11, 3, 23, 59, 59)), "23:59:59");
});

const ch = (name: string, createdAt: string | null = null, modifiedAt: number | null = null, proposer: string | null = null): SpectraChange => ({
  name,
  progress: null,
  proposer,
  createdAt,
  modifiedAt,
  docs: [],
});
const names = (list: SpectraChange[]) => list.map((c) => c.name);

test("Example: sorting", () => {
  const abc = [ch("a", "2026-11-01", 300), ch("b", "2026-11-03", 100), ch("c", null, 200)];
  assert.deepEqual(names(sortChanges(abc, "modified")), ["a", "c", "b"]);
  assert.deepEqual(names(sortChanges(abc, "created")), ["b", "a", "c"]);
  assert.deepEqual(names(sortChanges([ch("Beta"), ch("alpha"), ch("gamma")], "name")), ["alpha", "Beta", "gamma"]);
  assert.deepEqual(names(sortChanges([ch("a", null, null), ch("b", null, 5)], "modified")), ["b", "a"]);
});

test("changes without the sort key come last, ordered by name; the input is not mutated", () => {
  const list = [ch("z"), ch("m", "2026-01-01"), ch("b")];
  assert.deepEqual(names(sortChanges(list, "created")), ["m", "b", "z"]);
  assert.deepEqual(names(list), ["z", "m", "b"]);
});

test("Example: progress status", () => {
  const rows: [SpectraChange["progress"], string, string][] = [
    [null, "—", "draft"],
    [{ complete: 0, total: 4 }, "0/4", "notStarted"],
    [{ complete: 2, total: 4 }, "2/4", "inProgress"],
    [{ complete: 4, total: 4 }, "4/4", "complete"],
  ];
  for (const [p, label, status] of rows) {
    assert.equal(progressLabel(p), label);
    assert.equal(progressStatus(p), status);
  }
});

test("Scenario: Filtered count", () => {
  const active = [ch("add-x"), ch("add-y"), ch("fix-z")];
  const shown = filterChanges(active, "ADD", null);
  assert.deepEqual(names(shown), ["add-x", "add-y"]);
  assert.equal(groupHeader("active", false, shown.length, active.length, true), "▾ 進行中（2/3）");
});

test("group headers: unfiltered count, collapsed arrow, group names", () => {
  assert.equal(groupHeader("archived", true, 2, 2, false), "▸ 已封存（2）");
  assert.equal(groupHeader("parked", false, 0, 0, false), "▾ 暫存（0）");
  assert.equal(groupHeader("active", false, 3, 3, true), "▾ 進行中（3）");
});

test("proposer filter and the distinct proposers", () => {
  const data: SpectraData = {
    root: "/r",
    specDir: "openspec",
    truncated: false,
    active: [ch("a", null, null, "Ann"), ch("b", null, null, "Bob")],
    parked: [ch("c", null, null, "Ann")],
    archived: [ch("d")],
  };
  assert.deepEqual(proposersOf(data), ["Ann", "Bob"]);
  assert.deepEqual(names(filterChanges(data.active, "", "Bob")), ["b"]);
  assert.deepEqual(names(filterChanges(data.active, "", null)), ["a", "b"]);
});

test("command text, document reference and header", () => {
  assert.equal(commandText("apply", "add-x"), "/spectra-apply add-x");
  assert.equal(docRef("active", "add-x", "specs/a/spec.md"), "active/add-x/specs/a/spec.md");
  assert.equal(spectraHeader({ root: "/Users/x/git/myAgent" }), "Spectra · myAgent");
});

test("asSpectraData accepts the agent's shape only", () => {
  const good = { root: "/r", specDir: "openspec", truncated: false, active: [ch("a")], parked: [], archived: [] };
  assert.equal(asSpectraData(good), good);
  assert.equal(asSpectraData({ ...good, active: [{ name: 5 }] }), undefined);
  assert.equal(asSpectraData({ ...good, parked: undefined }), undefined);
  assert.equal(asSpectraData(null), undefined);
});

test("preferences: defaults collapse archived and sort by modified; stored values round-trip; bad values fall back", () => {
  assert.equal(SPECTRA_PREFS_KEY, "csr.spectra");
  assert.deepEqual(parseSpectraPrefs(null), { sort: "modified", collapsed: ["archived"] });
  assert.deepEqual(parseSpectraPrefs("not json"), { sort: "modified", collapsed: ["archived"] });
  assert.deepEqual(parseSpectraPrefs(serializeSpectraPrefs({ sort: "name", collapsed: [] })), { sort: "name", collapsed: [] });
  assert.deepEqual(parseSpectraPrefs(JSON.stringify({ v: 1, sort: "bogus", collapsed: ["parked", "x"] })), { sort: "modified", collapsed: ["parked"] });
});

test("Example: Markdown blocks", () => {
  assert.deepEqual(parseMarkdown("## Why"), [{ kind: "heading", level: 2, spans: [{ kind: "text", text: "Why" }] }]);
  assert.deepEqual(parseMarkdown("- [x] 1.1 Done"), [{ kind: "item", checked: true, depth: 0, spans: [{ kind: "text", text: "1.1 Done" }] }]);
  assert.deepEqual(parseMarkdown("  - [ ] 2.1 Pending"), [{ kind: "item", checked: false, depth: 1, spans: [{ kind: "text", text: "2.1 Pending" }] }]);
  assert.deepEqual(parseMarkdown("1. First"), [{ kind: "item", checked: null, depth: 0, spans: [{ kind: "text", text: "First" }] }]);
  assert.deepEqual(parseMarkdown("```ts\nconst a = 1;\n  <b>x</b>\n```"), [{ kind: "code", lines: ["const a = 1;", "  <b>x</b>"] }]);
  assert.deepEqual(parseMarkdown("---"), [{ kind: "rule" }]);
  assert.deepEqual(parseMarkdown("Use **SHALL** and `x`"), [
    {
      kind: "paragraph",
      spans: [
        { kind: "text", text: "Use " },
        { kind: "bold", text: "SHALL" },
        { kind: "text", text: " and " },
        { kind: "code", text: "x" },
      ],
    },
  ]);
  assert.deepEqual(parseMarkdown("[docs](https://a.b)"), [{ kind: "paragraph", spans: [{ kind: "text", text: "docs" }] }]);
});

test("Markdown: a link URL with parentheses is dropped whole", () => {
  assert.deepEqual(parseMarkdown("see [link](https://x.y/a_(b)) end"), [{ kind: "paragraph", spans: [{ kind: "text", text: "see link end" }] }]);
});

test("Markdown: markup stays text, consecutive lines join, tilde fences close only with tildes, unclosed fence runs to the end", () => {
  assert.deepEqual(parseMarkdown("<img src=x onerror=alert(1)>"), [{ kind: "paragraph", spans: [{ kind: "text", text: "<img src=x onerror=alert(1)>" }] }]);
  assert.deepEqual(parseMarkdown("one\ntwo\n\nthree"), [
    { kind: "paragraph", spans: [{ kind: "text", text: "one two" }] },
    { kind: "paragraph", spans: [{ kind: "text", text: "three" }] },
  ]);
  assert.deepEqual(parseMarkdown("~~~\n```\n~~~\nafter"), [{ kind: "code", lines: ["```"] }, { kind: "paragraph", spans: [{ kind: "text", text: "after" }] }]);
  assert.deepEqual(parseMarkdown("```\nopen"), [{ kind: "code", lines: ["open"] }]);
  assert.deepEqual(parseMarkdown("| a | b |\n| - | - |"), [
    { kind: "paragraph", spans: [{ kind: "text", text: "| a | b |" }] },
    { kind: "paragraph", spans: [{ kind: "text", text: "| - | - |" }] },
  ]);
  assert.deepEqual(parseMarkdown("####### seven"), [{ kind: "paragraph", spans: [{ kind: "text", text: "####### seven" }] }]);
});
