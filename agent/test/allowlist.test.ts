import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handleCmd } from "../src/allowlist.ts";
import type { Hc, HcTerminalRecord } from "../src/hc.ts";
import { HcFailure } from "../src/hc.ts";
import type { CmdFrame } from "../../shared/protocol.ts";

// Real `hc ls --json` captured while t4x waited for a Bash approval (task 1.1):
// t2 = zsh (local), t4x = claude-code live blocked (local), macmini/t1 = claude-code over the machine link.
const lsFixture = JSON.parse(readFileSync(new URL("./fixtures/hc-ls-waiting.json", import.meta.url), "utf8"))
  .terminals as HcTerminalRecord[];

function fakeHc(overrides: Partial<Hc> = {}) {
  const calls: string[] = [];
  const hc: Hc = {
    ls: async () => {
      calls.push("ls");
      return lsFixture;
    },
    get: async (t) => {
      calls.push(`get ${t}`);
      return { address: t };
    },
    read: async (t) => {
      calls.push(`read ${t}`);
      return "screen";
    },
    screen: async (t) => {
      calls.push(`screen ${t}`);
      return "screen";
    },
    send: async (t, text) => {
      calls.push(`send ${t} ${text}`);
      return {};
    },
    keys: async (t, k) => {
      calls.push(`keys ${t} ${k}`);
      return {};
    },
    interrupt: async (t) => {
      calls.push(`interrupt ${t}`);
      return {};
    },
    ...overrides,
  };
  return { hc, calls };
}

const cmd = (c: Partial<CmdFrame>): CmdFrame => ({ type: "cmd", id: "x", host: "macbook", action: "read", origin: "o1", ...c });

test("Action allowlist: exec is refused and runs no hc command", async () => {
  const { hc, calls } = fakeHc();
  const r = await handleCmd(cmd({ action: "exec", text: "ls" }), hc);
  assert.deepEqual(r, { type: "result", id: "x", origin: "o1", ok: false, error: "action_not_allowed" });
  assert.deepEqual(calls, []);
});

test("Action allowlist: frames without a string id are not answered", async () => {
  const { hc } = fakeHc();
  assert.equal(await handleCmd({ ...cmd({}), id: 5 as unknown as string }, hc), null);
});

test("list returns only local terminals, normalised", async () => {
  const { hc } = fakeHc();
  const r = await handleCmd(cmd({ action: "list" }), hc);
  assert.ok(r && r.ok);
  const addresses = (r.data as { address: string }[]).map((t) => t.address).sort();
  assert.deepEqual(addresses, ["t2", "t4x"]);
});

// The host-agent spec's "target checks" example table.
const targetRows: [target: string, expected: "allowed" | "target_not_allowed"][] = [
  ["t4x", "allowed"], // claude-code, live
  ["t2", "target_not_allowed"], // zsh
  ["macmini/t1", "target_not_allowed"], // remote, seen over the machine link
  ["t9z", "target_not_allowed"], // not listed
  ["t4w; rm -rf ~", "target_not_allowed"], // pattern fails
];
for (const [target, expected] of targetRows) {
  test(`Target restricted to live local Claude Code terminals: ${target} → ${expected}`, async () => {
    const { hc, calls } = fakeHc();
    const r = await handleCmd(cmd({ action: "send", target, text: "hi" }), hc);
    assert.ok(r);
    if (expected === "allowed") {
      assert.equal(r.ok, true);
      assert.deepEqual(calls, ["ls", `send ${target} hi`]);
    } else {
      assert.equal(r.ok, false);
      assert.equal(!r.ok && r.error, "target_not_allowed");
      assert.ok(!calls.some((c) => c.startsWith("send")), "hc send never runs");
    }
  });
}

test("Target restricted: a finished claude-code terminal is refused", async () => {
  const { hc } = fakeHc({ ls: async () => [{ address: "t4x", agent: "claude-code", state: "finished" }] });
  const r = await handleCmd(cmd({ action: "read", target: "t4x" }), hc);
  assert.equal(r && !r.ok && r.error, "target_not_allowed");
});

test("Key and text limits: ctrl+c is refused", async () => {
  const { hc, calls } = fakeHc();
  const r = await handleCmd(cmd({ action: "key", target: "t4x", key: "ctrl+c" }), hc);
  assert.equal(r && !r.ok && r.error, "key_not_allowed");
  assert.deepEqual(calls, []);
});

test("Key and text limits: every allowlisted key is accepted", async () => {
  for (const key of ["1", "9", "enter", "esc", "up", "down", "tab", "end"]) {
    const { hc, calls } = fakeHc();
    const r = await handleCmd(cmd({ action: "key", target: "t4x", key }), hc);
    assert.equal(r?.ok, true, key);
    assert.deepEqual(calls, ["ls", `keys t4x ${key}`]);
  }
});

test("Key and text limits: End key accepted", async () => {
  const { hc, calls } = fakeHc();
  const r = await handleCmd(cmd({ action: "key", target: "t4x", key: "end" }), hc);
  assert.equal(r?.ok, true);
  assert.deepEqual(calls, ["ls", "keys t4x end"]);
});

test("Key and text limits: an escape sequence (U+001B) in a prompt is refused", async () => {
  const { hc, calls } = fakeHc();
  const r = await handleCmd(cmd({ action: "send", target: "t4x", text: "hi\u001b[A" }), hc);
  assert.equal(r && !r.ok && r.error, "text_not_allowed");
  assert.deepEqual(calls, []);
});

test("Key and text limits: length 1–4000, newline and tab allowed, carriage return refused", async () => {
  const cases: [string, boolean][] = [
    ["", false],
    ["a".repeat(4000), true],
    ["a".repeat(4001), false],
    ["許".repeat(4000), true],
    ["line1\nline2\tx", true],
    ["a\rb", false],
    ["\u0085", false],
  ];
  for (const [text, allowed] of cases) {
    const { hc } = fakeHc();
    const r = await handleCmd(cmd({ action: "send", target: "t4x", text }), hc);
    assert.equal(r?.ok, allowed, JSON.stringify(text.slice(0, 10)) + ` (${text.length})`);
  }
});

test("hc failures are reported, not fatal: an hc error becomes hc_failed", async () => {
  const { hc } = fakeHc({
    read: async () => {
      throw new HcFailure("boom");
    },
  });
  const r = await handleCmd(cmd({ action: "read", target: "t4x" }), hc);
  assert.deepEqual(r, { type: "result", id: "x", origin: "o1", ok: false, error: "hc_failed", detail: "boom" });
});
