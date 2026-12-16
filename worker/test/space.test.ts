// Runs with `node --test worker/test/space.test.ts` (excluded from the Workers vitest pool).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyFrame,
  allRows,
  emptyModel,
  parsePrefs,
  prefsKey,
  spaceFromQuery,
  spaceModel,
  spaceUrl,
  SPACE_DEFAULT_OPTIONS,
  DEFAULT_OPTIONS,
  PREFS_KEY,
} from "../src/dashboard/model.ts";
import type { Terminal } from "../../shared/protocol.ts";

test("space from the URL (Single-space page example)", () => {
  const cases: [string, string | null][] = [
    ["", null],
    ["?space=", null],
    ["?space=%20%20", null],
    ["?space=myAgent", "myAgent"],
    ["?space=pts%20news%20site", "pts news site"],
    ["?space=%20myAgent%20", "myAgent"],
    ["?host=macbook&address=t6s", null],
  ];
  for (const [search, want] of cases) assert.equal(spaceFromQuery(search), want, search || "(none)");
});

test("space URL is encoded and round-trips", () => {
  assert.equal(spaceUrl("myAgent"), "/?space=myAgent");
  assert.equal(spaceUrl("pts news site"), "/?space=pts%20news%20site");
  assert.equal(spaceUrl("a&b=c/#?"), "/?space=a%26b%3Dc%2F%23%3F");
  assert.equal(spaceFromQuery(spaceUrl("a&b=c/#?").slice(1)), "a&b=c/#?");
});

test("space page defaults (List preferences remembered per browser example)", () => {
  assert.equal(PREFS_KEY, "csr.listPrefs");
  assert.equal(prefsKey(null), "csr.listPrefs");
  assert.equal(prefsKey("myAgent"), "csr.listPrefs.space:myAgent");
  assert.equal(prefsKey("pts news site"), "csr.listPrefs.space:pts news site");
  assert.equal(SPACE_DEFAULT_OPTIONS.groupBy, "host");
  assert.deepEqual({ ...SPACE_DEFAULT_OPTIONS, groupBy: "workspace" }, DEFAULT_OPTIONS);
  // main page: absent → workspace
  assert.equal(parsePrefs(null).groupBy, "workspace");
  // space page: absent → host; invalid → host; stored status → status
  assert.equal(parsePrefs(null, SPACE_DEFAULT_OPTIONS).groupBy, "host");
  assert.equal(parsePrefs("not json", SPACE_DEFAULT_OPTIONS).groupBy, "host");
  assert.equal(parsePrefs('{"v":1,"groupBy":"status"}', SPACE_DEFAULT_OPTIONS).groupBy, "status");
  assert.equal(parsePrefs('{"v":1,"groupBy":"bogus","sortBy":"turn"}', SPACE_DEFAULT_OPTIONS).groupBy, "host");
  assert.equal(parsePrefs('{"v":1,"groupBy":"bogus","sortBy":"turn"}', SPACE_DEFAULT_OPTIONS).sortBy, "turn");
});

const term = (address: string, where: string): Terminal => ({ address, agent: "claude-code", cwd: "/tmp", state: "live", status: "idle", turn: 0, where });

function twoHosts() {
  const m = emptyModel();
  applyFrame(m, { type: "agent", host: "macbook", online: true });
  applyFrame(m, { type: "agent", host: "macmini", online: false });
  applyFrame(m, { type: "snapshot", host: "macbook", at: 1, terminals: [term("t6s", "myAgent / 1"), term("t4c", "newssite / 2")] });
  applyFrame(m, { type: "snapshot", host: "macmini", at: 1, terminals: [term("t12", "myAgent / 1")] });
  return m;
}

test("Only the space's sessions: spaceModel keeps every host, only the space's terminals", () => {
  const m = twoHosts();
  const s = spaceModel(m, "myAgent");
  assert.deepEqual(
    allRows(s).map((r) => `${r.host} ${r.address}`).sort(),
    ["macbook t6s", "macmini t12"],
  );
  assert.deepEqual([...s.hosts.keys()].sort(), ["macbook", "macmini"]);
  assert.equal(s.hosts.get("macbook")!.online, true);
  assert.equal(s.hosts.get("macmini")!.online, false);
  // The input model is unchanged.
  assert.equal(allRows(m).length, 3);
});

test("Unknown space: no rows, hosts kept", () => {
  const s = spaceModel(twoHosts(), "nothing-here");
  assert.equal(allRows(s).length, 0);
  assert.deepEqual([...s.hosts.keys()].sort(), ["macbook", "macmini"]);
});

import { createDestination, createParams, view } from "../src/dashboard/model.ts";
import { reportInbox } from "../src/dashboard/report.ts";
import type { SessionReport } from "../../shared/protocol.ts";

test("Needs input and reports stay in the space: another workspace's review report is left out", () => {
  const review = (id: string): SessionReport => ({ id, at: 1, issue: 12, summary: "s", commits: [], verification: [], blockers: [], decisions: [], post: "review" });
  const m = emptyModel();
  applyFrame(m, { type: "agent", host: "macbook", online: true });
  applyFrame(m, {
    type: "snapshot",
    host: "macbook",
    at: 1,
    terminals: [
      { ...term("t6s", "myAgent / 1"), report: review("a") },
      { ...term("t4c", "newssite / 2"), status: "blocked", report: review("b") },
    ],
  });
  assert.deepEqual(reportInbox(m, new Set()).map((e) => e.address).sort(), ["t4c", "t6s"], "the main page lists both");
  const s = spaceModel(m, "myAgent");
  assert.deepEqual(reportInbox(s, new Set()).map((e) => e.address), ["t6s"]);
  assert.deepEqual(view(s, SPACE_DEFAULT_OPTIONS).needsInput.map((r) => r.address), []);
});

test("Create from the space header: the workspace group is found under host grouping", () => {
  // Only macbook online; the space holds t6s on macbook; the page is grouped by host (the space default).
  const m = emptyModel();
  applyFrame(m, { type: "agent", host: "macbook", online: true });
  applyFrame(m, { type: "snapshot", host: "macbook", at: 1, terminals: [term("t6s", "myAgent / 1"), term("t4c", "newssite / 2")] });
  const s = spaceModel(m, "myAgent");
  assert.equal(view(s, SPACE_DEFAULT_OPTIONS).groups.find((g) => g.key === "myAgent"), undefined, "no workspace group under host grouping");
  const g = view(s, { ...SPACE_DEFAULT_OPTIONS, groupBy: "workspace" }).groups.find((x) => x.key === "myAgent");
  assert.ok(g);
  const to = createDestination(g, "macbook", "");
  assert.deepEqual(to, { target: "t6s" });
  assert.deepEqual(createParams(to!, "fix", undefined), { target: "t6s", text: "fix" });
});

import { workspaceSource } from "../src/dashboard/model.ts";

/** macbook (online or not) with myAgent t4w and acme t1; macbook2 online with myAgent t9 and t12; zed online with myAgent t1. */
function sourceModel(macbookOnline: boolean) {
  const m = emptyModel();
  applyFrame(m, { type: "agent", host: "macbook", online: macbookOnline });
  applyFrame(m, { type: "agent", host: "zed", online: true });
  applyFrame(m, { type: "agent", host: "macbook2", online: true });
  applyFrame(m, { type: "snapshot", host: "macbook", at: 1, terminals: [term("t4w", "myAgent / Claude Code"), term("t1", "acme / 1")] });
  applyFrame(m, { type: "snapshot", host: "macbook2", at: 1, terminals: [term("t9", "myAgent / 1"), term("t12", "myAgent / 2")] });
  applyFrame(m, { type: "snapshot", host: "zed", at: 1, terminals: [term("t1", "myAgent / 3")] });
  return m;
}

test("workspaceSource: the selected session when it is online and in the workspace", () => {
  assert.deepEqual(workspaceSource(sourceModel(true), "myAgent", { host: "macbook", address: "t4w" }), { host: "macbook", address: "t4w" });
});

test("workspaceSource: an offline selected host falls back to the first online host A→Z, smallest address", () => {
  // macbook2 < zed; on macbook2 "t12" < "t9" in string order.
  assert.deepEqual(workspaceSource(sourceModel(false), "myAgent", { host: "macbook", address: "t4w" }), { host: "macbook2", address: "t12" });
});

test("workspaceSource: a selection in another workspace is not used", () => {
  assert.deepEqual(workspaceSource(sourceModel(true), "myAgent", { host: "macbook", address: "t1" }), { host: "macbook", address: "t4w" });
});

test("workspaceSource: no selection picks the first online host A→Z with the workspace", () => {
  assert.deepEqual(workspaceSource(sourceModel(true), "myAgent", null), { host: "macbook", address: "t4w" });
  assert.deepEqual(workspaceSource(sourceModel(true), "acme", null), { host: "macbook", address: "t1" });
  assert.deepEqual(workspaceSource(sourceModel(false), "myAgent", null), { host: "macbook2", address: "t12" });
});

test("workspaceSource: a selection that is no longer listed is not used", () => {
  assert.deepEqual(workspaceSource(sourceModel(true), "myAgent", { host: "macbook", address: "gone" }), { host: "macbook", address: "t4w" });
});

test("workspaceSource: null when no online host has a session in the workspace", () => {
  assert.equal(workspaceSource(sourceModel(false), "acme", { host: "macbook", address: "t1" }), null);
  assert.equal(workspaceSource(sourceModel(true), "nothing-here", null), null);
});
