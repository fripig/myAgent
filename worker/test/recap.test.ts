// Runs with `node --test worker/test/recap.test.ts` (excluded from the Workers vitest pool).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_OPTIONS, applyFrame, emptyModel, findRow, recapAge, view } from "../src/dashboard/model.ts";
import type { Terminal } from "../../shared/protocol.ts";

const S = 1000;
const MIN = 60 * S;
const H = 60 * MIN;

test("Example: recap age", () => {
  const now = Date.UTC(2026, 11, 10, 12);
  const rows: [number, string][] = [
    [20 * S, "剛剛"],
    [-5 * MIN, "剛剛"],
    [1 * MIN, "1 分鐘前"],
    [59 * MIN + 59 * S, "59 分鐘前"],
    [60 * MIN, "1 小時前"],
    [23 * H + 59 * MIN, "23 小時前"],
    [24 * H, "1 天前"],
    [75 * H, "3 天前"],
  ];
  for (const [ago, age] of rows) assert.equal(recapAge(now - ago, now), age, `${ago} ms ago`);
});

const term = (t: Partial<Terminal> & { address: string }): Terminal => ({
  agent: "claude-code",
  cwd: "/Users/x/git/pts/2026-election",
  state: "live",
  status: "done",
  turn: 19,
  ...t,
});

test("Claude Code recap on session rows and the panel: rows carry the recap and its time", () => {
  const m = emptyModel();
  applyFrame(m, {
    type: "snapshot",
    host: "macbook",
    at: 1,
    terminals: [term({ address: "t3m", where: "2026-election / #37", recap: "目標是清理 Spectra change。", recapAt: 1796474690980 }), term({ address: "t4x", where: "2026-election / 1" })],
  });
  const r = findRow(m, "macbook", "t3m")!;
  assert.equal(r.label, "2026-election / #37");
  assert.equal(r.recap, "目標是清理 Spectra change。");
  assert.equal(r.recapAt, 1796474690980);
  const none = findRow(m, "macbook", "t4x")!;
  assert.ok(!("recap" in none) && !("recapAt" in none));
});

test("a recap without a usable time is kept without one; an empty recap is dropped", () => {
  const m = emptyModel();
  applyFrame(m, {
    type: "snapshot",
    host: "macbook",
    at: 1,
    terminals: [term({ address: "a", recap: "R", recapAt: Number.NaN }), term({ address: "b", recap: "" })],
  });
  const a = findRow(m, "macbook", "a")!;
  assert.equal(a.recap, "R");
  assert.ok(!("recapAt" in a));
  assert.ok(!("recap" in findRow(m, "macbook", "b")!));
});

test("a recap changes no label, group, sort or filter result", () => {
  const terminals = [
    term({ address: "t3m", where: "2026-election / #37", status: "done" }),
    term({ address: "t48", where: "newssite / #303", status: "idle", turn: 31 }),
  ];
  const withRecap = terminals.map((t) => ({ ...t, recap: "newssite 2026-election t48 done", recapAt: 1 }));
  for (const opts of [
    DEFAULT_OPTIONS,
    { ...DEFAULT_OPTIONS, groupBy: "status" as const, sortBy: "turn" as const },
    { ...DEFAULT_OPTIONS, query: "newssite" },
    { ...DEFAULT_OPTIONS, query: "recap-only-text" },
  ]) {
    const shape = (ts: Terminal[]) => {
      const m = emptyModel();
      applyFrame(m, { type: "snapshot", host: "macbook", at: 1, terminals: ts });
      const v = view(m, opts);
      return JSON.stringify(v.groups.map((g) => [g.key, g.rows.map((r) => [r.address, r.label])]));
    };
    assert.equal(shape(withRecap), shape(terminals), JSON.stringify(opts));
  }
});
