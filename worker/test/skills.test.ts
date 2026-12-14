// Runs with `node --test worker/test/skills.test.ts` (excluded from the Workers vitest pool).
import { test } from "node:test";
import assert from "node:assert/strict";
import { asSkillsData, createSkillsCache, fillPrompt, groupBySource, matchSkills, slashQuery, suggestKey } from "../src/dashboard/skills.ts";
import type { SkillEntry } from "../../shared/protocol.ts";

const e = (name: string, source: SkillEntry["source"] = "personal", description: string | null = null): SkillEntry => ({
  name,
  description,
  argumentHint: null,
  source,
  kind: "skill",
});
const names = (list: SkillEntry[]) => list.map((s) => s.name);

// ---------- Skill suggestions in the prompt box ----------

test("slashQuery: the query after a leading slash with the caret at the end, else null", () => {
  assert.equal(slashQuery("/", 1), "");
  assert.equal(slashQuery("/spe", 4), "spe");
  assert.equal(slashQuery("/spe", 2), null);
  assert.equal(slashQuery("/deploy now", 11), null);
  assert.equal(slashQuery("fix /dep", 8), null);
  assert.equal(slashQuery("", 0), null);
  assert.equal(slashQuery("/a\nb", 4), null);
});

test("Skill suggestions in the prompt box: typing slash suggests skills", () => {
  const list = [e("spectra-apply"), e("spectra-archive"), e("deploy")];
  assert.deepEqual(names(matchSkills(list, "spe", 8)), ["spectra-apply", "spectra-archive"]);
});

test("Skill suggestions in the prompt box: matching and ordering example", () => {
  const three = [e("deploy"), e("spectra-apply"), e("obsidian:defuddle")];
  const rows: [SkillEntry[], string, string[] | null][] = [
    [three, "/", ["deploy", "spectra-apply", "obsidian:defuddle"]],
    [three, "/DEF", ["obsidian:defuddle"]],
    [[e("app-review"), e("spectra-apply"), e("apply")], "/app", ["app-review", "apply", "spectra-apply"]],
    [[e("deploy")], "/deploy now", null],
    [[e("deploy")], "fix /dep", null],
  ];
  for (const [list, text, shown] of rows) {
    const q = slashQuery(text, text.length);
    assert.deepEqual(q === null ? null : names(matchSkills(list, q, 8)), shown, text);
  }
});

test("matchSkills keeps at most the limit", () => {
  const list = Array.from({ length: 12 }, (_, i) => e(`s${i}`));
  assert.equal(matchSkills(list, "s", 8).length, 8);
});

test("fillPrompt: exactly slash, name and one space", () => {
  assert.equal(fillPrompt("spectra-apply"), "/spectra-apply ");
});

test("Skill suggestions in the prompt box: Enter fills instead of sending while an entry is highlighted", () => {
  assert.deepEqual(suggestKey({ count: 3, highlight: 0 }, "Enter"), { kind: "fill", index: 0 });
  assert.deepEqual(suggestKey({ count: 3, highlight: 2 }, "Tab"), { kind: "fill", index: 2 });
  assert.deepEqual(suggestKey({ count: 0, highlight: -1 }, "Enter"), { kind: "pass" });
  assert.deepEqual(suggestKey({ count: 3, highlight: 0 }, "ArrowDown"), { kind: "move", index: 1 });
  assert.deepEqual(suggestKey({ count: 3, highlight: 2 }, "ArrowDown"), { kind: "move", index: 0 });
  assert.deepEqual(suggestKey({ count: 3, highlight: 0 }, "ArrowUp"), { kind: "move", index: 2 });
  assert.deepEqual(suggestKey({ count: 3, highlight: 0 }, "Escape"), { kind: "close" });
  assert.deepEqual(suggestKey({ count: 3, highlight: 0 }, "a"), { kind: "pass" });
});

test("Skill suggestions in the prompt box: list fetched once per session", async () => {
  const sent: string[] = [];
  const cache = createSkillsCache(async (host, address) => {
    sent.push(`${host}/${address}`);
    return { dir: "/r", skills: [e("deploy")], truncated: false };
  });
  const a = cache.get("mac", "t1");
  const b = cache.get("mac", "t1");
  assert.equal(a, b);
  await a;
  await cache.get("mac", "t1");
  await cache.get("mac", "t2");
  assert.deepEqual(sent, ["mac/t1", "mac/t2"]);
});

test("Skill suggestions in the prompt box: a failed fetch is reported and not cached", async () => {
  let n = 0;
  const cache = createSkillsCache(async () => {
    n++;
    throw new Error("action_not_allowed");
  });
  await assert.rejects(cache.get("mac", "t1"), /action_not_allowed/);
  await assert.rejects(cache.get("mac", "t1"));
  assert.equal(n, 2);
});

test("Skill panel beside the prompt box: refresh replaces the cache", async () => {
  let round = 0;
  const cache = createSkillsCache(async () => {
    round++;
    return { dir: "/r", skills: round === 1 ? [e("deploy")] : [e("deploy"), e("new-skill")], truncated: false };
  });
  await cache.get("mac", "t1");
  const fresh = await cache.refresh("mac", "t1");
  assert.equal(round, 2);
  assert.deepEqual(names(matchSkills(fresh.skills, "new", 8)), ["new-skill"]);
  assert.deepEqual(names((await cache.get("mac", "t1")).skills), ["deploy", "new-skill"]);
});

// ---------- Skill panel beside the prompt box ----------

test("Skill panel beside the prompt box: grouped by source, empty groups hidden", () => {
  const groups = groupBySource([e("p1", "project"), e("x:a", "plugin"), e("x:b", "plugin")], "");
  assert.deepEqual(
    groups.map((g) => [g.label, names(g.entries)]),
    [
      ["專案", ["p1"]],
      ["Plugin", ["x:a", "x:b"]],
    ],
  );
});

test("groupBySource filters on name or description, case-insensitively", () => {
  const list = [e("deploy", "project", "Ship it"), e("csr-report", "personal", "End-of-task REPORT"), e("other", "personal")];
  assert.deepEqual(groupBySource(list, "ship").map((g) => names(g.entries)), [["deploy"]]);
  assert.deepEqual(groupBySource(list, "report").map((g) => names(g.entries)), [["csr-report"]]);
  assert.deepEqual(groupBySource(list, "zzz"), []);
});

test("asSkillsData accepts the agent's shape and rejects anything else", () => {
  const good = { dir: "/r", truncated: false, skills: [{ name: "a", description: null, argumentHint: "x", source: "plugin", kind: "command" }] };
  assert.deepEqual(asSkillsData(good), good);
  assert.equal(asSkillsData({ dir: "/r", truncated: false, skills: [{ name: "a", source: "elsewhere", kind: "skill" }] }), undefined);
  assert.equal(asSkillsData({ dir: "/r", skills: [] }), undefined);
  assert.equal(asSkillsData(null), undefined);
});
