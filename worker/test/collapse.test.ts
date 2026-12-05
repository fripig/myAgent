// Runs with `node --test worker/test/collapse.test.ts` (excluded from the Workers vitest pool).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_OPTIONS,
  applyFrame,
  clearFilters,
  collapseAll,
  collapseKey,
  emptyModel,
  expandAll,
  filtersActive,
  groupSummary,
  parsePrefs,
  serializePrefs,
  toggleCollapsed,
  view,
  type ListOptions,
} from "../src/dashboard/model.ts";
import type { Terminal } from "../../shared/protocol.ts";

const term = (t: Partial<Terminal> & { address: string }): Terminal => ({
  agent: "claude-code",
  cwd: "/tmp",
  state: "live",
  status: "idle",
  turn: 0,
  ...t,
});

function model() {
  const m = emptyModel();
  applyFrame(m, { type: "agent", host: "macbook", online: true });
  applyFrame(m, {
    type: "snapshot",
    host: "macbook",
    at: 1,
    terminals: [
      term({ address: "t1", where: "newssite / #303 GeneApi", status: "working" }),
      term({ address: "t2", where: "newssite / a", status: "working" }),
      term({ address: "t3", where: "newssite / b", status: "blocked" }),
      term({ address: "t4", where: "newssite / c" }),
      term({ address: "t5", where: "newssite / d", status: "done" }),
      term({ address: "t6", where: "myAgent / 1" }),
      term({ address: "t7", where: "openab / 1" }),
      term({ address: "t8", where: "macbook / x" }),
    ],
  });
  return m;
}

const group = (m: ReturnType<typeof model>, o: ListOptions, key: string) => view(m, o).groups.find((g) => g.key === key)!;

test("Collapse one workspace", () => {
  const m = model();
  assert.equal(collapseKey("workspace", "newssite"), "workspace:newssite");
  const o = toggleCollapsed(DEFAULT_OPTIONS, collapseKey("workspace", "newssite"));
  assert.deepEqual(o.collapsed, ["workspace:newssite"]);
  const v = view(m, o);
  const news = v.groups.find((g) => g.key === "newssite")!;
  assert.equal(news.collapsed, true);
  assert.equal(news.rows.length, 5);
  assert.equal(groupSummary(news), "· 5（2 working、1 blocked）");
  assert.deepEqual(v.groups.filter((g) => g.key !== "newssite").map((g) => g.collapsed), [false, false, false]);
  assert.ok(v.needsInput.some((r) => r.address === "t3"));
  assert.equal(groupSummary(group(m, o, "myAgent")), "· 1");
  assert.deepEqual(toggleCollapsed(o, "workspace:newssite").collapsed, []);
});

test("Same name in another grouping", () => {
  const m = model();
  const o = toggleCollapsed(DEFAULT_OPTIONS, collapseKey("workspace", "macbook"));
  assert.equal(group(m, o, "macbook").collapsed, true);
  assert.equal(group(m, { ...o, groupBy: "host" }, "macbook").collapsed, false);
});

test("Search expands everything", () => {
  const m = model();
  const o = toggleCollapsed(DEFAULT_OPTIONS, "workspace:newssite");
  const searching = { ...o, query: "303" };
  const news = group(m, searching, "newssite");
  assert.equal(news.collapsed, false);
  assert.deepEqual(news.rows.map((r) => r.address), ["t1"]);
  assert.equal(group(m, { ...o, query: "  " }, "newssite").collapsed, true);
  assert.equal(group(m, { ...searching, query: "" }, "newssite").collapsed, true);
});

test("Collapse all and expand all", () => {
  const m = model();
  const base = { ...DEFAULT_OPTIONS, collapsed: ["host:macmini"] };
  const all = collapseAll(base, view(m, base).groups);
  assert.deepEqual(view(m, all).groups.map((g) => g.collapsed), [true, true, true, true]);
  assert.ok(all.collapsed.includes("host:macmini"));
  assert.equal(collapseAll(all, view(m, all).groups).collapsed.length, all.collapsed.length, "no duplicates");
  const none = expandAll(all);
  assert.deepEqual(view(m, none).groups.map((g) => g.collapsed), [false, false, false, false]);
  assert.deepEqual(none.collapsed, ["host:macmini"]);
});

test("clearFilters keeps collapsed groups and filtersActive ignores them", () => {
  const o = { ...DEFAULT_OPTIONS, collapsed: ["workspace:newssite"], query: "x" };
  assert.deepEqual(clearFilters(o).collapsed, ["workspace:newssite"]);
  assert.equal(filtersActive({ ...DEFAULT_OPTIONS, collapsed: ["workspace:newssite"] }), false);
});

// ---------- stored collapsed groups ----------

test("List preferences remembered per browser: stored value parsing, collapsed column", () => {
  const cases: [string | null, string, string, boolean, string[]][] = [
    [null, "workspace", "name", false, []],
    ["not json", "workspace", "name", false, []],
    ['{"v":1,"groupBy":"status","sortBy":"bogus","hideIdle":true}', "status", "name", true, []],
    ['{"v":1,"groupBy":"host","sortBy":"turn","statuses":["done",7],"hosts":["macmini"],"hideIdle":"yes"}', "host", "turn", false, []],
    ['{"v":1,"collapsed":["workspace:newssite",3,"bogus:x","host:","status:done"]}', "workspace", "name", false, ["workspace:newssite", "status:done"]],
  ];
  for (const [text, groupBy, sortBy, hideIdle, collapsed] of cases) {
    const p = parsePrefs(text);
    assert.deepEqual([p.groupBy, p.sortBy, p.hideIdle, p.collapsed], [groupBy, sortBy, hideIdle, collapsed], String(text));
  }
});

test("Stored collapsed groups keep only the first 200 entries", () => {
  const many = Array.from({ length: 250 }, (_, i) => `workspace:w${i}`);
  const p = parsePrefs(JSON.stringify({ v: 1, collapsed: many }));
  assert.equal(p.collapsed.length, 200);
  assert.deepEqual(p.collapsed, many.slice(0, 200));
});

test("Collapsed groups survive a round trip and the search text is not stored", () => {
  const o: ListOptions = { ...DEFAULT_OPTIONS, groupBy: "host", query: "news", collapsed: ["host:macmini", "workspace:newssite"] };
  const text = serializePrefs(o);
  assert.ok(!text.includes("news\""));
  assert.deepEqual(parsePrefs(text).collapsed, ["host:macmini", "workspace:newssite"]);
});

test("the folded '?' status group (empty status, e.g. tagged Codex rows) survives a reload", () => {
  const folded = toggleCollapsed({ ...DEFAULT_OPTIONS, groupBy: "status" }, collapseKey("status", ""));
  assert.deepEqual(folded.collapsed, ["status:"]);
  assert.deepEqual(parsePrefs(serializePrefs(folded)).collapsed, ["status:"]);
  // Empty host and workspace keys stay invalid.
  assert.deepEqual(parsePrefs(JSON.stringify({ v: 1, collapsed: ["host:", "workspace:", "status:"] })).collapsed, ["status:"]);
});
