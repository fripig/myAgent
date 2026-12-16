// Runs with `node --test worker/test/list-controls.test.ts` (excluded from the Workers vitest pool).
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyFrame, clearFilters, parsePrefs, serializePrefs, PREFS_KEY, emptyModel, filtersActive, view, workspaceOf, type ListOptions, DEFAULT_OPTIONS } from "../src/dashboard/model.ts";
import type { Terminal } from "../../shared/protocol.ts";

const term = (t: Partial<Terminal> & { address: string }): Terminal => ({
  agent: "claude-code",
  cwd: "/tmp",
  state: "live",
  status: "idle",
  turn: 0,
  ...t,
});

const opts = (o: Partial<ListOptions> = {}): ListOptions => ({ ...DEFAULT_OPTIONS, ...o });

function model(hosts: Record<string, Terminal[]>, offline: string[] = []) {
  const m = emptyModel();
  for (const [host, terminals] of Object.entries(hosts)) {
    applyFrame(m, { type: "agent", host, online: !offline.includes(host) });
    applyFrame(m, { type: "snapshot", host, at: 1, terminals });
  }
  return m;
}

const shape = (v: ReturnType<typeof view>) => v.groups.map((g) => [g.title, g.rows.map((r) => r.address)]);

// ---------- Sessions grouped by a selectable key and labelled by Herdr name ----------

test("Two hosts: grouped by host, non-claude terminals hidden", () => {
  const m = model({
    macbook: [term({ address: "t4w", where: "w1" }), term({ address: "t2", agent: "zsh" })],
    macmini: [term({ address: "t1", where: "w2" })],
  });
  assert.deepEqual(shape(view(m, opts({ groupBy: "host" }))), [
    ["macbook", ["t4w"]],
    ["macmini", ["t1"]],
  ]);
});

test("Default workspace grouping across hosts", () => {
  const m = model({
    macbook: [term({ address: "t4c", where: "newssite / Claude Code" }), term({ address: "t48", where: "newssite / #303 GeneApi" })],
    macmini: [term({ address: "t1", where: "openab / 1" })],
  });
  assert.equal(DEFAULT_OPTIONS.groupBy, "workspace");
  const v = view(m);
  assert.deepEqual(shape(v), [
    ["newssite", ["t48", "t4c"]],
    ["openab", ["t1"]],
  ]);
  assert.deepEqual(
    v.groups.flatMap((g) => g.rows.map((r) => r.host)),
    ["macbook", "macbook", "macmini"],
  );
});

test("Group by status: blocked, working, idle, done order", () => {
  const m = model({
    macbook: [
      term({ address: "a", status: "done" }),
      term({ address: "b", status: "blocked" }),
      term({ address: "c", status: "idle" }),
      term({ address: "d", status: "working" }),
    ],
  });
  assert.deepEqual(shape(view(m, opts({ groupBy: "status" }))), [
    ["blocked", ["b"]],
    ["working", ["d"]],
    ["idle", ["c"]],
    ["done", ["a"]],
  ]);
});

test("Group by status: unknown and empty statuses come last", () => {
  const m = model({ macbook: [term({ address: "a", status: "" }), term({ address: "b", status: "weird" }), term({ address: "c", status: "done" })] });
  assert.deepEqual(shape(view(m, opts({ groupBy: "status" }))), [
    ["done", ["c"]],
    ["?", ["a"]],
    ["weird", ["b"]],
  ]);
});

test("workspace key example table", () => {
  const rows: [Partial<Terminal>, string][] = [
    [{ where: "newssite / #303 GeneApi", cwd: "/Users/x/git/pts/newssite" }, "newssite"],
    [{ where: "pts news site / main", cwd: "/Users/x/git/pts/news_site" }, "pts news site"],
    [{ where: "solo", cwd: "/tmp" }, "solo"],
    [{ name: "csr-test", cwd: "/tmp/csr-test" }, "csr-test"],
    [{ cwd: "/Users/x/git/pts/newssite" }, "newssite"],
    [{ cwd: "" }, "t9"],
  ];
  for (const [t, want] of rows) assert.equal(workspaceOf({ address: "t9", cwd: "", ...t }), want, JSON.stringify(t));
});

test("rows carry cwd, turn and workspace", () => {
  const m = model({ macmini: [term({ address: "t6", where: "pts news site / main", cwd: "/x/news_site", turn: 12 })] });
  const r = view(m).groups[0]!.rows[0]!;
  assert.deepEqual([r.cwd, r.turn, r.workspace], ["/x/news_site", 12, "pts news site"]);
});

// ---------- Filter the session list ----------

const addresses = (v: ReturnType<typeof view>) => v.groups.flatMap((g) => g.rows.map((r) => r.address)).sort();

test("Text search across fields", () => {
  const m = model({
    macbook: [
      term({ address: "t4f", where: "pts-argocd / #23 newssite 冷備", cwd: "/Users/x/git/pts/pts-argocd" }),
      term({ address: "t2f", where: "pts-argocd / 1", cwd: "/Users/x/git/pts/newssite" }),
      term({ address: "t4w", where: "myAgent / 1", cwd: "/Users/x/git/sideproject/myAgent" }),
    ],
  });
  const v = view(m, opts({ query: "  ARGOCD " }));
  assert.deepEqual(addresses(v), ["t2f", "t4f"]);
  assert.deepEqual([v.shown, v.total], [2, 3]);
});

test("Text search matches cwd, address and host too", () => {
  const m = model({
    macbook: [term({ address: "t4w", where: "a / 1", cwd: "/x/sideproject/myAgent" }), term({ address: "t48", where: "b / 1" })],
    macmini: [term({ address: "t1", where: "c / 1" })],
  });
  assert.deepEqual(addresses(view(m, opts({ query: "sideproject" }))), ["t4w"]);
  assert.deepEqual(addresses(view(m, opts({ query: "T48" }))), ["t48"]);
  assert.deepEqual(addresses(view(m, opts({ query: "macmini" }))), ["t1"]);
  assert.deepEqual(addresses(view(m, opts({ query: "   " }))), ["t1", "t48", "t4w"]);
});

test("Text search matches the session name", () => {
  const m = model({
    macbook2: [term({ address: "t3", where: "reports / 1", sessionName: "daily-issue-report-history" }), term({ address: "t4w", where: "myAgent / 1" })],
  });
  const v = view(m, opts({ query: "DAILY-issue" }));
  assert.deepEqual(addresses(v), ["t3"]);
  assert.deepEqual([v.shown, v.total], [1, 2]);
});

test("Filters combine", () => {
  const m = model({
    macbook: [term({ address: "b1", status: "working" })],
    macmini: [term({ address: "m1", status: "working" }), term({ address: "m2", status: "done" })],
  });
  const v = view(m, opts({ statuses: ["working"], hosts: ["macmini"] }));
  assert.deepEqual(addresses(v), ["m1"]);
  assert.deepEqual([v.shown, v.total], [1, 3]);
});

test("Hide idle keeps blocked pinned", () => {
  const m = model({
    macbook: [
      term({ address: "t6", status: "blocked", statusMsg: "approve Bash: git push" }),
      term({ address: "w", status: "working" }),
      term({ address: "i", status: "idle" }),
      term({ address: "d", status: "done" }),
    ],
  });
  const v = view(m, opts({ hideIdle: true, statuses: ["working"] }));
  assert.deepEqual(addresses(v), ["w"]);
  assert.deepEqual(v.needsInput.map((r) => r.address), ["t6"]);
  assert.deepEqual(addresses(view(m, opts({ hideIdle: true }))), ["t6", "w"]);
});

test("Clear filters", () => {
  const m = model({
    macbook: [term({ address: "a", where: "news / 1", status: "done" }), term({ address: "b", where: "other / 1", status: "working" })],
  });
  const before = opts({ groupBy: "status", query: "news", statuses: ["done"], hideIdle: true });
  assert.equal(filtersActive(before), true);
  assert.deepEqual(addresses(view(m, before)), []);
  const after = clearFilters(before);
  assert.equal(after.groupBy, "status");
  assert.equal(after.sortBy, before.sortBy);
  assert.equal(filtersActive(after), false);
  assert.deepEqual(addresses(view(m, after)), ["a", "b"]);
});

test("filtersActive: each filter alone counts, grouping and sort do not", () => {
  assert.equal(filtersActive(DEFAULT_OPTIONS), false);
  assert.equal(filtersActive(opts({ groupBy: "status", sortBy: "turn" })), false);
  assert.equal(filtersActive(opts({ query: " x " })), true);
  assert.equal(filtersActive(opts({ query: "   " })), false);
  assert.equal(filtersActive(opts({ statuses: ["done"] })), true);
  assert.equal(filtersActive(opts({ hosts: ["macmini"] })), true);
  assert.equal(filtersActive(opts({ hideIdle: true })), true);
});

// ---------- Sort sessions within groups ----------

const rowsOf = (v: ReturnType<typeof view>) => v.groups[0]!.rows.map((r) => r.address);

test("Sort by turn", () => {
  const m = model({
    macbook: [
      term({ address: "t2d", where: "newssite / a", turn: 84 }),
      term({ address: "t48", where: "newssite / b", turn: 27 }),
      term({ address: "t4c", where: "newssite / c", turn: 95 }),
    ],
  });
  assert.deepEqual(rowsOf(view(m, opts({ sortBy: "turn" }))), ["t4c", "t2d", "t48"]);
});

test("Sort by status", () => {
  const m = model({
    macbook: [
      term({ address: "a", where: "w / a", status: "done" }),
      term({ address: "b", where: "w / b", status: "working" }),
      term({ address: "c", where: "w / c", status: "idle" }),
      term({ address: "d", where: "w / d", status: "blocked" }),
    ],
  });
  assert.deepEqual(rowsOf(view(m, opts({ sortBy: "status" }))), ["d", "b", "c", "a"]);
});

test("Sort by name is the default; ties break by label, host, address", () => {
  assert.equal(DEFAULT_OPTIONS.sortBy, "name");
  const m = model({
    macmini: [term({ address: "z1", where: "w / same", turn: 5 })],
    macbook: [term({ address: "z2", where: "w / same", turn: 5 }), term({ address: "a9", where: "w / same", turn: 5 }), term({ address: "x", where: "w / alpha", turn: 1 })],
  });
  assert.deepEqual(rowsOf(view(m)), ["x", "a9", "z2", "z1"]);
  assert.deepEqual(rowsOf(view(m, opts({ sortBy: "turn" }))), ["a9", "z2", "z1", "x"]);
});

// ---------- Errors and offline state are visible ----------

test("One host goes offline: host status line and stale rows in workspace grouping", () => {
  const m = model({ macbook: [term({ address: "t4w", where: "myAgent / 1" })], macmini: [term({ address: "t1", where: "openab / 1" })] });
  applyFrame(m, { type: "agent", host: "macbook", online: false });
  const v = view(m);
  assert.deepEqual(v.hostStates, [
    { host: "macbook", online: false },
    { host: "macmini", online: true },
  ]);
  const rows = v.groups.flatMap((g) => g.rows.map((r) => [r.address, r.online]));
  assert.deepEqual(rows, [
    ["t4w", false],
    ["t1", true],
  ]);
  assert.ok(v.groups.every((g) => g.online === undefined));
});

test("Offline host under host grouping: header kept with no rows; empty online host omitted", () => {
  const m = model(
    {
      macbook: [term({ address: "t4w", where: "myAgent / 1" })],
      macmini: [term({ address: "t1", where: "openab / 1" })],
      spare: [term({ address: "s1", where: "zzz / 1" })],
    },
    ["macbook"],
  );
  const v = view(m, opts({ groupBy: "host", query: "openab" }));
  assert.deepEqual(
    v.groups.map((g) => [g.key, g.online, g.rows.map((r) => r.address)]),
    [
      ["macbook", false, []],
      ["macmini", true, ["t1"]],
    ],
  );
});

// ---------- List preferences remembered per browser ----------

test("stored value parsing example table", () => {
  const cases: [string | null, string, string, boolean][] = [
    [null, "workspace", "name", false],
    ["not json", "workspace", "name", false],
    ['{"v":1,"groupBy":"status","sortBy":"bogus","hideIdle":true}', "status", "name", true],
    ['{"v":1,"groupBy":"host","sortBy":"turn","statuses":["done",7],"hosts":["macmini"],"hideIdle":"yes"}', "host", "turn", false],
  ];
  for (const [text, groupBy, sortBy, hideIdle] of cases) {
    const p = parsePrefs(text);
    assert.deepEqual([p.groupBy, p.sortBy, p.hideIdle], [groupBy, sortBy, hideIdle], String(text));
  }
  const last = parsePrefs(cases[3]![0]);
  assert.deepEqual([last.statuses, last.hosts], [["done"], ["macmini"]]);
  assert.deepEqual([parsePrefs(null).statuses, parsePrefs(null).hosts], [[], []]);
});

test("stored value parsing: non-object JSON and other versions fall back to defaults", () => {
  for (const text of ["[]", "42", "null", '"x"', '{"v":2,"groupBy":"status"}', '{"groupBy":"status"}']) {
    assert.equal(parsePrefs(text).groupBy, "workspace", text);
  }
});

test("Choice survives reload: query is not stored", () => {
  assert.equal(PREFS_KEY, "csr.listPrefs");
  const chosen = opts({ groupBy: "status", sortBy: "turn", query: "news", statuses: ["working"], hosts: ["macbook"], hideIdle: true });
  const text = serializePrefs(chosen);
  assert.deepEqual(JSON.parse(text), { v: 1, groupBy: "status", sortBy: "turn", statuses: ["working"], hosts: ["macbook"], hideIdle: true, collapsed: [] });
  assert.ok(!text.includes("news"));
  assert.deepEqual({ ...parsePrefs(text), query: "" }, { ...chosen, query: "" });
});
