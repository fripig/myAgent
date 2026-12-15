import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleCmd, type IssueDeps } from "../src/allowlist.ts";
import type { Hc, HcTerminalRecord } from "../src/hc.ts";
import { HcFailure } from "../src/hc.ts";
import type { CmdFrame, SpectraData } from "../../shared/protocol.ts";
import { createTool, type FileReader, type ProcessRunner } from "../src/issues.ts";
import { parseLaunchers } from "../src/launchers.ts";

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
    lsTagged: async (id) => {
      calls.push(`ls ${id}`);
      return [];
    },
    get: async (t) => {
      calls.push(`get ${t}`);
      return { address: t };
    },
    read: async (t) => {
      calls.push(`read ${t}`);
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
    create: async (cwd, name, space, prompt) => {
      calls.push(`create ${cwd} ${name ?? "-"} ${space ?? "-"}${prompt === undefined ? "" : ` ${prompt}`}`);
      return { address: "t5a" };
    },
    close: async (t) => {
      calls.push(`close ${t}`);
      return { closed: t };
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

// ---------- create ----------

const getWith = (rec: Partial<HcTerminalRecord>) => async (t: string) => ({ address: t, ...rec }) as HcTerminalRecord;

/** A fake hc whose `get` returns `rec` and is still recorded in `calls`. */
function withSibling(rec: Partial<HcTerminalRecord>) {
  const f = fakeHc();
  f.hc.get = async (t) => {
    f.calls.push(`get ${t}`);
    return { address: t, ...rec } as HcTerminalRecord;
  };
  return f;
}

test("Session created with a name", async () => {
  const { hc, calls } = withSibling({ cwd: "/Users/x/git/newssite", foreground: { argv: ["claude"], cwd: "/Users/x/git/myAgent" }, labels: { "herdr.space": "spd42" } });
  const created: unknown[] = [];
  hc.create = async (cwd, name, space) => {
    created.push([cwd, name, space]);
    return { address: "t5a" };
  };
  const r = await handleCmd(cmd({ action: "create", target: "t4x", text: "fix login" }), hc);
  assert.deepEqual(r, { type: "result", id: "x", ok: true, data: { address: "t5a" }, origin: "o1" });
  assert.deepEqual(created, [["/Users/x/git/myAgent", "fix login", "spd42"]]);
  assert.deepEqual(calls, ["ls", "get t4x"]);
});

test("Sibling outside Herdr desktop: no label, no name", async () => {
  const { hc, calls } = withSibling({ cwd: "/a/c" });
  const r = await handleCmd(cmd({ action: "create", target: "t4x" }), hc);
  assert.equal(r?.ok, true);
  assert.deepEqual(calls, ["ls", "get t4x", "create /a/c - -"]);
});

test("Create beside a shell refused", async () => {
  const { hc, calls } = fakeHc();
  const r = await handleCmd(cmd({ action: "create", target: "t2" }), hc);
  assert.equal(r?.ok, false);
  assert.equal(r && !r.ok && r.error, "target_not_allowed");
  assert.deepEqual(calls, ["ls"]);
});

test("Create targets must be local: macmini/t1 refused", async () => {
  const { hc, calls } = fakeHc();
  const r = await handleCmd(cmd({ action: "create", target: "macmini/t1" }), hc);
  assert.equal(r && !r.ok && r.error, "target_not_allowed");
  assert.deepEqual(calls, []);
});

test("Cap reached", async () => {
  const many: HcTerminalRecord[] = Array.from({ length: 40 }, (_, i) => ({ address: `t${(i + 100).toString(36)}`, agent: "claude-code", state: "live" }));
  const { hc, calls } = fakeHc({
    ls: async () => {
      calls.push("ls");
      return [...many, { address: "t4x", agent: "claude-code", state: "live" }].slice(0, 40);
    },
  });
  const target = many[0]!.address;
  const r = await handleCmd(cmd({ action: "create", target }), hc);
  assert.equal(r && !r.ok && r.error, "session_limit");
  assert.deepEqual(calls, ["ls"]);
});

test("Cap counts only live local claude-code terminals", async () => {
  const rows: HcTerminalRecord[] = [
    ...Array.from({ length: 39 }, (_, i) => ({ address: `t${(i + 100).toString(36)}`, agent: "claude-code", state: "live" })),
    { address: "tz1", agent: "claude-code", state: "finished" },
    { address: "tz2", agent: "zsh", state: "live" },
    { address: "macmini/t1", agent: "claude-code", state: "live" },
  ];
  const { hc } = fakeHc({ ls: async () => rows, get: getWith({ cwd: "/a" }) });
  const r = await handleCmd(cmd({ action: "create", target: rows[0]!.address }), hc);
  assert.equal(r?.ok, true);
});

test("session name checks example table", async () => {
  const cases: [string | undefined, boolean][] = [
    [undefined, true],
    ["fix login", true],
    ["a".repeat(64), true],
    ["a".repeat(65), false],
    ["a\tb", false],
    ["a\nb", false],
    ["", false],
  ];
  for (const [text, allowed] of cases) {
    const { hc, calls } = fakeHc({ get: getWith({ cwd: "/a" }) });
    const frame = text === undefined ? cmd({ action: "create", target: "t4x" }) : cmd({ action: "create", target: "t4x", text });
    const r = await handleCmd(frame, hc);
    assert.equal(r?.ok, allowed, JSON.stringify(text));
    if (!allowed) {
      assert.equal(r && !r.ok && r.error, "text_not_allowed");
      assert.ok(!calls.some((c) => c.startsWith("create")));
    }
  }
});

test("working directory choice example table", async () => {
  const cases: [Partial<HcTerminalRecord>, string][] = [
    [{ foreground: { argv: ["claude"], cwd: "/a/myAgent" }, cwd: "/a/newssite" }, "/a/myAgent"],
    [{ foreground: { argv: ["/Users/x/.local/bin/claude", "-n", "y"], cwd: "/a/b" }, cwd: "/a/c" }, "/a/b"],
    [{ foreground: { argv: ["node"], cwd: "/a/b" }, cwd: "/a/c" }, "/a/c"],
    [{ cwd: "/a/c" }, "/a/c"],
  ];
  for (const [rec, want] of cases) {
    const { hc, calls } = fakeHc({ get: getWith(rec) });
    await handleCmd(cmd({ action: "create", target: "t4x" }), hc);
    assert.equal(calls.at(-1), `create ${want} - -`, JSON.stringify(rec));
  }
});

test("create fails when the sibling has no directory", async () => {
  const { hc, calls } = fakeHc({ get: getWith({}) });
  const r = await handleCmd(cmd({ action: "create", target: "t4x" }), hc);
  assert.equal(r && !r.ok && r.error, "hc_failed");
  assert.ok(!calls.some((c) => c.startsWith("create")));
});

// ---------- create in a named directory ----------

import { nodeDirs } from "../src/allowlist.ts";
import { symlinkSync } from "node:fs";

/** A real home under the temp dir (resolved, so macOS /var → /private/var does not matter). */
function tmpHome() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "csr-cwd-")));
  const home = join(base, "x");
  mkdirSync(join(home, "git", "myAgent"), { recursive: true });
  writeFileSync(join(home, "notes.txt"), "n");
  const outside = join(base, "outside");
  mkdirSync(outside);
  symlinkSync(outside, join(home, "etc-link"));
  mkdirSync(join(base, "xy", "git"), { recursive: true });
  return { base, home, outside, dirs: nodeDirs(home) };
}

test("Session created in a named directory", async () => {
  const { home, dirs } = tmpHome();
  const { hc, calls } = fakeHc();
  const r = await handleCmd(cmd({ action: "create", cwd: `${home}/git/myAgent`, text: "fix login" }), hc, undefined, undefined, undefined, dirs);
  assert.deepEqual(r, { type: "result", id: "x", ok: true, data: { address: "t5a" }, origin: "o1" });
  assert.deepEqual(calls, ["ls", `create ${home}/git/myAgent fix login -`]);
});

test("Create with a directory skips the target check", async () => {
  const { home, dirs } = tmpHome();
  const { hc } = fakeHc();
  const r = await handleCmd(cmd({ action: "create", cwd: `${home}/git/myAgent` }), hc, undefined, undefined, undefined, dirs);
  assert.equal(r?.ok, true);
});

test("Session for an issue in a named directory", async () => {
  const { home, dirs } = tmpHome();
  const { hc, calls } = fakeHc();
  const { deps, started } = fakeIssueTool("https://github.com/fripig/myAgent.git");
  const r = await handleCmd(cmd({ action: "create", cwd: `${home}/git/myAgent`, text: "#12 新增登入頁", issue: 12 }), hc, undefined, deps, undefined, dirs);
  assert.equal(r?.ok, true);
  assert.equal(calls.at(-1), `create ${home}/git/myAgent #12 新增登入頁 - ${GITHUB_PROMPT_12}`);
  assert.deepEqual(started, [["git", "remote", "get-url", "origin"]]);
});

test("Directory with a target refused", async () => {
  const { home, dirs } = tmpHome();
  const { hc, calls } = fakeHc();
  const r = await handleCmd(cmd({ action: "create", target: "t4x", cwd: `${home}/git/myAgent` }), hc, undefined, undefined, undefined, dirs);
  assert.equal(r && !r.ok && r.error, "cwd_not_allowed");
  assert.ok(!calls.some((c) => c.startsWith("get") || c.startsWith("create")));
});

test("Directory without a directory checker refused", async () => {
  const { hc, calls } = fakeHc();
  const r = await handleCmd(cmd({ action: "create", cwd: "/Users/x/git/myAgent" }), hc);
  assert.equal(r && !r.ok && r.error, "cwd_not_allowed");
  assert.ok(!calls.some((c) => c.startsWith("create")));
});

test("Directory check runs after the launcher and before the cap", async () => {
  const { dirs } = tmpHome();
  const { hc } = fakeHc();
  const r = await handleCmd(cmd({ action: "create", cwd: "/nope", launcher: "bash" }), hc, undefined, undefined, undefined, dirs);
  assert.equal(r && !r.ok && r.error, "launcher_not_allowed");
  const many: HcTerminalRecord[] = Array.from({ length: 40 }, (_, i) => ({ address: `t${(i + 100).toString(36)}`, agent: "claude-code", state: "live" }));
  const full = fakeHc({ ls: async () => many });
  const r2 = await handleCmd(cmd({ action: "create", cwd: "/nope" }), full.hc, undefined, undefined, undefined, dirs);
  assert.equal(r2 && !r2.ok && r2.error, "cwd_not_allowed");
});

test("directory checks example table", async () => {
  const { base, home, dirs } = tmpHome();
  // Spec rows use home /Users/x; here home is <base>/x, /tmp is <base>/outside.
  const cases: [unknown, string | null][] = [
    [`${home}/git/myAgent`, `${home}/git/myAgent`],
    [home, home],
    [`${home}/git/../git/myAgent`, `${home}/git/myAgent`],
    [`${home}/git/nope`, null],
    [`${home}/notes.txt`, null],
    [`${home}/etc-link`, null],
    [`${base}/xy/git`, null],
    [`${base}/outside`, null],
    ["git/myAgent", null],
    ["", null],
    [`${home}/a\nb`, null],
    [[home], null],
    [`${home}/${"a".repeat(1024)}`, null],
  ];
  for (const [cwd, want] of cases) {
    const { hc, calls } = fakeHc();
    const r = await handleCmd(cmd({ action: "create", cwd: cwd as string }), hc, undefined, undefined, undefined, dirs);
    if (want === null) {
      assert.equal(r && !r.ok && r.error, "cwd_not_allowed", JSON.stringify(cwd));
      assert.ok(!calls.some((c) => c.startsWith("create")), JSON.stringify(cwd));
    } else {
      assert.equal(r?.ok, true, JSON.stringify(cwd));
      assert.equal(calls.at(-1), `create ${want} - -`, JSON.stringify(cwd));
    }
  }
});

// ---------- close ----------

test("Session closed", async () => {
  const { hc, calls } = fakeHc();
  const r = await handleCmd(cmd({ action: "close", target: "t4x" }), hc);
  assert.deepEqual(r, { type: "result", id: "x", ok: true, data: { closed: "t4x" }, origin: "o1" });
  assert.deepEqual(calls, ["ls", "close t4x"]);
});

test("Closing a shell refused", async () => {
  const { hc, calls } = fakeHc();
  const r = await handleCmd(cmd({ action: "close", target: "t2" }), hc);
  assert.equal(r && !r.ok && r.error, "target_not_allowed");
  assert.deepEqual(calls, ["ls"]);
});

test("Kill fails: close reports hc_failed with the detail", async () => {
  const { hc } = fakeHc({
    close: async () => {
      throw new HcFailure("no such terminal");
    },
  });
  const r = await handleCmd(cmd({ action: "close", target: "t4x" }), hc);
  assert.deepEqual(r, { type: "result", id: "x", ok: false, error: "hc_failed", detail: "no such terminal", origin: "o1" });
});

test("create checks the target before the name: shell t2 with a bad name is target_not_allowed", async () => {
  const { hc, calls } = fakeHc();
  const r = await handleCmd(cmd({ action: "create", target: "t2", text: "a".repeat(65) }), hc);
  assert.equal(r && !r.ok && r.error, "target_not_allowed");
  assert.deepEqual(calls, ["ls"]);
});

// ---- mouse ----

import { TermWatcher } from "../src/watch.ts";
import type { Attacher, AttachHandlers } from "../src/attach.ts";

async function watchedT4x(size = { cols: 154, rows: 41 }, origin = "u1") {
  const written: Buffer[] = [];
  let handlers!: AttachHandlers;
  const attacher: Attacher = {
    async attach(_t, _o, h) {
      handlers = h;
      return { write: (b) => void written.push(b), close() {} };
    },
  };
  const w = new TermWatcher({ getSize: async () => size, attacher, emit() {} });
  const { hc, calls } = fakeHc();
  const r = await handleCmd({ type: "cmd", id: "w", host: "macbook", origin, action: "watch", target: "t4x" }, hc, w);
  assert.equal(r?.ok, true);
  const out = (s: string) => handlers.onData(Buffer.from(s, "latin1"));
  const mouse = (m: unknown, from = origin) =>
    handleCmd({ type: "cmd", id: "m", host: "macbook", origin: from, action: "mouse", target: "t4x", mouse: m } as CmdFrame, hc, w);
  return { w, hc, calls, written, out, mouse };
}

const refused = { type: "result", id: "m", origin: "u1", ok: false, error: "mouse_not_allowed" };

test("Mouse input: SGR click", async () => {
  const t = await watchedT4x();
  t.out("\x1b[?1000h\x1b[?1006h");
  assert.deepEqual(await t.mouse({ kind: "press", button: "left", col: 10, row: 5 }), { type: "result", id: "m", origin: "u1", ok: true, data: {} });
  assert.deepEqual(
    t.written.map((b) => b.toString("latin1")),
    ["\x1b[<0;10;5M"],
  );
});

test("Mouse input: Mouse reporting off", async () => {
  const t = await watchedT4x();
  assert.deepEqual(await t.mouse({ kind: "press", button: "left", col: 1, row: 1 }), refused);
  t.out("\x1b[?1000h");
  t.out("\x1b[?1000l");
  assert.deepEqual(await t.mouse({ kind: "press", button: "left", col: 1, row: 1 }), refused);
  assert.equal(t.written.length, 0);
});

test("Mouse input: No lease", async () => {
  const t = await watchedT4x();
  t.out("\x1b[?1000h\x1b[?1006h");
  assert.deepEqual(await t.mouse({ kind: "press", button: "left", col: 1, row: 1 }, "u2"), { ...refused, origin: "u2" });
  assert.equal(t.written.length, 0);
});

test("Mouse input: Position outside the screen", async () => {
  const t = await watchedT4x();
  t.out("\x1b[?1000h\x1b[?1006h");
  assert.deepEqual(await t.mouse({ kind: "press", button: "left", col: 155, row: 1 }), refused);
  assert.equal(t.written.length, 0);
});

test("Mouse input: Legacy encoding beyond its range", async () => {
  const t = await watchedT4x({ cols: 240, rows: 50 });
  t.out("\x1b[?1000h");
  assert.deepEqual(await t.mouse({ kind: "press", button: "left", col: 230, row: 1 }), refused);
  assert.equal(t.written.length, 0);
});

test("Mouse input: a missing or malformed mouse object is refused", async () => {
  const t = await watchedT4x();
  t.out("\x1b[?1000h\x1b[?1006h");
  for (const m of [undefined, null, "click", { kind: "press" }, { kind: "press", button: "left", col: "1", row: 1 }]) {
    assert.deepEqual(await t.mouse(m), refused, JSON.stringify(m));
  }
  assert.equal(t.written.length, 0);
});

test("Mouse input: needs a watcher, and runs no hc command", async () => {
  const { hc } = fakeHc();
  const cmd = { type: "cmd", id: "m", host: "macbook", origin: "u1", action: "mouse", target: "t4x", mouse: { kind: "press", button: "left", col: 1, row: 1 } } as CmdFrame;
  assert.deepEqual(await handleCmd(cmd, hc), { ...refused, error: "action_not_allowed" });
  const t = await watchedT4x();
  t.out("\x1b[?1000h\x1b[?1006h");
  const before = t.calls.length;
  await t.mouse({ kind: "press", button: "left", col: 1, row: 1 });
  assert.equal(t.calls.length, before);
});

// ---------- issues ----------

/** A tool backed by a fake process: answers rev-parse, remote and the list; records argv after the shell prefix. */
function fakeIssueTool(remote = "https://github.com/fripig/myAgent.git", list = "[]") {
  const started: string[][] = [];
  const run: ProcessRunner = async (argv) => {
    const args = argv.slice(4);
    started.push(args);
    const stdout = args[1] === "rev-parse" ? "/Users/x/git/myAgent\n" : args[1] === "remote" ? `${remote}\n` : list;
    return { stdout, stderr: "", code: 0, timedOut: false, overflow: false };
  };
  const read: FileReader = async () => {
    throw new Error("ENOENT");
  };
  return { deps: { tool: createTool(run), read }, started };
}

test("Disallowed action starts no tool", async () => {
  const { hc } = fakeHc();
  const { deps, started } = fakeIssueTool();
  const r = await handleCmd(cmd({ action: "exec", text: "ls" }), hc, undefined, deps);
  assert.equal(r && !r.ok && r.error, "action_not_allowed");
  assert.deepEqual(started, []);
});

test("Issues for a shell refused", async () => {
  const { hc, calls } = fakeHc();
  const { deps, started } = fakeIssueTool();
  const r = await handleCmd(cmd({ action: "issues", target: "t2" }), hc, undefined, deps);
  assert.equal(r && !r.ok && r.error, "target_not_allowed");
  assert.deepEqual(calls, ["ls"]);
  assert.deepEqual(started, []);
});

test("issues for a live claude-code target lists the issues of its directory's repository", async () => {
  const { hc, calls } = withSibling({ cwd: "/a/other", foreground: { argv: ["claude"], cwd: "/Users/x/git/myAgent/sub" } });
  const list = JSON.stringify([{ number: 12, title: "新增登入頁", labels: [{ name: "進行中" }], url: "https://github.com/fripig/myAgent/issues/12", updatedAt: "2026-12-01T00:00:00Z" }]);
  const { deps, started } = fakeIssueTool(undefined, list);
  const r = await handleCmd(cmd({ action: "issues", target: "t4x" }), hc, undefined, deps);
  assert.equal(r?.ok, true);
  const data = r && r.ok ? (r.data as { root: string; provider: string; issues: unknown[] }) : undefined;
  assert.equal(data?.root, "/Users/x/git/myAgent");
  assert.equal(data?.provider, "github");
  assert.deepEqual(data?.issues, [{ id: 12, title: "新增登入頁", url: "https://github.com/fripig/myAgent/issues/12", updatedAt: "2026-12-01T00:00:00Z", status: "進行中", labels: ["進行中"] }]);
  assert.deepEqual(calls, ["ls", "get t4x"]);
  assert.deepEqual(started.map((a) => a[0]), ["git", "git", "gh"]);
});

test("issues with scope all lists without the assignee filter; any other scope lists assigned issues", async () => {
  const all = fakeIssueTool();
  const r = await handleCmd(cmd({ action: "issues", target: "t4x", scope: "all" }), withSibling({ cwd: "/a/other", foreground: { argv: ["claude"], cwd: "/Users/x/git/myAgent" } }).hc, undefined, all.deps);
  assert.equal(r && r.ok && (r.data as { scope: string }).scope, "all");
  assert.ok(!all.started.at(-1)!.includes("@me"));
  const other = fakeIssueTool();
  const r2 = await handleCmd(cmd({ action: "issues", target: "t4x", scope: "everyone" }), withSibling({ cwd: "/a/other", foreground: { argv: ["claude"], cwd: "/Users/x/git/myAgent" } }).hc, undefined, other.deps);
  assert.equal(r2 && r2.ok && (r2.data as { scope: string }).scope, "mine");
  assert.ok(other.started.at(-1)!.includes("@me"));
});

test("issues reports issues_failed when the target has no directory", async () => {
  const { hc } = fakeHc({ get: getWith({}) });
  const { deps, started } = fakeIssueTool();
  const r = await handleCmd(cmd({ action: "issues", target: "t4x" }), hc, undefined, deps);
  assert.deepEqual(r, { type: "result", id: "x", ok: false, error: "issues_failed", detail: "no working directory for target", origin: "o1" });
  assert.deepEqual(started, []);
});

test("issues reports a tool failure as issues_failed with its detail", async () => {
  const { hc } = fakeHc({ get: getWith({ cwd: "/tmp" }) });
  const run: ProcessRunner = async () => ({ stdout: "", stderr: "fatal: not a git repository", code: 128, timedOut: false, overflow: false });
  const r = await handleCmd(cmd({ action: "issues", target: "t4x" }), hc, undefined, { tool: createTool(run) });
  assert.deepEqual(r, { type: "result", id: "x", ok: false, error: "issues_failed", detail: "not a git repository", origin: "o1" });
});

// ---------- create with an issue ----------

const GITHUB_PROMPT_12 =
  "請先用 `gh issue view 12 --json title,body,labels,comments` 讀取 issue #12 的內容與留言，摘要需求、驗收條件與待釐清的地方。摘要完先停下來等我指示，不要開始改程式碼。";
const GITLAB_PROMPT_12 =
  "請先用 `glab issue view 12 --comments` 讀取 issue #12 的內容與留言，摘要需求、驗收條件與待釐清的地方。摘要完先停下來等我指示，不要開始改程式碼。";

test("Session created for a GitHub issue", async () => {
  const { hc, calls } = withSibling({ foreground: { argv: ["claude"], cwd: "/Users/x/git/myAgent" } });
  const { deps, started } = fakeIssueTool("https://github.com/fripig/myAgent.git");
  const r = await handleCmd(cmd({ action: "create", target: "t4x", text: "#12 新增登入頁", issue: 12 }), hc, undefined, deps);
  assert.equal(r?.ok, true);
  assert.equal(calls.at(-1), `create /Users/x/git/myAgent #12 新增登入頁 - ${GITHUB_PROMPT_12}`);
  assert.deepEqual(started, [["git", "remote", "get-url", "origin"]]);
});

test("Issue number refused", async () => {
  const { hc, calls } = fakeHc({ get: getWith({ cwd: "/a" }) });
  const { deps, started } = fakeIssueTool();
  const r = await handleCmd(cmd({ action: "create", target: "t4x", issue: "12; rm -rf ~" as unknown as number }), hc, undefined, deps);
  assert.equal(r && !r.ok && r.error, "text_not_allowed");
  assert.deepEqual(calls, ["ls"]);
  assert.deepEqual(started, []);
});

test("issue checks example table", async () => {
  const cases: [unknown, string, "none" | "github" | "gitlab" | "refused"][] = [
    [undefined, "https://github.com/a/b", "none"],
    [12, "git@github.com:a/b.git", "github"],
    [12, "https://gitlab.example.com/a/b.git", "gitlab"],
    [12, "", "gitlab"], // git fails
    [999999, "https://github.com/a/b", "github"],
    [0, "https://github.com/a/b", "refused"],
    [1000000, "https://github.com/a/b", "refused"],
    [1.5, "https://github.com/a/b", "refused"],
    ["12", "https://github.com/a/b", "refused"],
  ];
  for (const [issue, remote, want] of cases) {
    const { hc, calls } = fakeHc({ get: getWith({ cwd: "/a" }) });
    const started: string[][] = [];
    const run: ProcessRunner = async (argv) => {
      started.push(argv.slice(4));
      return remote === ""
        ? { stdout: "", stderr: "fatal: not a git repository", code: 128, timedOut: false, overflow: false }
        : { stdout: `${remote}\n`, stderr: "", code: 0, timedOut: false, overflow: false };
    };
    const frame = issue === undefined ? cmd({ action: "create", target: "t4x" }) : cmd({ action: "create", target: "t4x", issue: issue as number });
    const r = await handleCmd(frame, hc, undefined, { tool: createTool(run) });
    const label = JSON.stringify([issue, remote]);
    if (want === "refused") {
      assert.equal(r && !r.ok && r.error, "text_not_allowed", label);
      assert.ok(!calls.some((c) => c.startsWith("get") || c.startsWith("create")), label);
      continue;
    }
    assert.equal(r?.ok, true, label);
    const last = calls.at(-1)!;
    if (want === "none") {
      assert.equal(last, "create /a - -", label);
      assert.deepEqual(started, [], label);
    } else {
      const n = issue as number;
      const viewed = want === "github" ? `gh issue view ${n} --json title,body,labels,comments` : `glab issue view ${n} --comments`;
      assert.ok(last.startsWith(`create /a - - 請先用 \`${viewed}\` 讀取 issue #${n} 的內容`), `${label} ${last}`);
      if (n === 12) assert.equal(last, `create /a - - ${want === "github" ? GITHUB_PROMPT_12 : GITLAB_PROMPT_12}`, label);
    }
  }
});

test("create with an issue is refused when the agent was started without a tool", async () => {
  const { hc, calls } = fakeHc({ get: getWith({ cwd: "/a" }) });
  const r = await handleCmd(cmd({ action: "create", target: "t4x", issue: 12 }), hc);
  assert.equal(r && !r.ok && r.error, "action_not_allowed");
  assert.ok(!calls.some((c) => c.startsWith("create")));
});

test("issues is refused when the agent was started without a tool", async () => {
  const { hc, calls } = fakeHc();
  const r = await handleCmd(cmd({ action: "issues", target: "t4x" }), hc);
  assert.equal(r && !r.ok && r.error, "action_not_allowed");
  assert.deepEqual(calls, []);
});

// ---------- spectra ----------

/** A repository at a temp root with one active change; the tool answers toplevel with it and fails the common dir. */
async function spectraRepo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "spectra-allow-")));
  mkdirSync(join(root, "openspec/changes/add-x"), { recursive: true });
  writeFileSync(join(root, "openspec/changes/add-x/proposal.md"), "## Why");
  const started: string[][] = [];
  const run: ProcessRunner = async (argv) => {
    const args = argv.slice(4);
    started.push(args);
    return args.includes("--show-toplevel")
      ? { stdout: root + "\n", stderr: "", code: 0, timedOut: false, overflow: false }
      : { stdout: "", stderr: "", code: 128, timedOut: false, overflow: false };
  };
  return { root, deps: { tool: createTool(run) }, started };
}

for (const action of ["spectra", "spectra-doc"]) {
  test(`Spectra for a shell refused: ${action}`, async () => {
    const { hc, calls } = fakeHc();
    const { deps, started } = await spectraRepo();
    const r = await handleCmd(cmd({ action, target: "t2", text: "active/add-x/proposal.md" }), hc, undefined, deps);
    assert.equal(r && !r.ok && r.error, "target_not_allowed");
    assert.deepEqual(calls, ["ls"]);
    assert.deepEqual(started, []);
  });

  test(`${action} is refused when the agent was started without a tool`, async () => {
    const { hc, calls } = fakeHc();
    const r = await handleCmd(cmd({ action, target: "t4x" }), hc);
    assert.equal(r && !r.ok && r.error, "action_not_allowed");
    assert.deepEqual(calls, []);
  });

  test(`${action} reports spectra_failed when the target has no directory`, async () => {
    const { hc } = fakeHc({ get: getWith({}) });
    const { deps, started } = await spectraRepo();
    const r = await handleCmd(cmd({ action, target: "t4x", text: "active/add-x/proposal.md" }), hc, undefined, deps);
    assert.deepEqual(r, { type: "result", id: "x", ok: false, error: "spectra_failed", detail: "no working directory for target", origin: "o1" });
    assert.deepEqual(started, []);
  });
}

test("Spectra actions allowed: spectra lists the changes of the target's repository", async () => {
  const { root, deps, started } = await spectraRepo();
  const { hc, calls } = withSibling({ cwd: "/a/other", foreground: { argv: ["claude"], cwd: join(root, "openspec") } });
  const r = await handleCmd(cmd({ action: "spectra", target: "t4x" }), hc, undefined, deps);
  assert.equal(r?.ok, true);
  const data = r && r.ok ? (r.data as SpectraData) : undefined;
  assert.equal(data?.root, root);
  assert.deepEqual(data?.active.map((c) => [c.name, c.docs]), [["add-x", ["proposal.md"]]]);
  assert.deepEqual(calls, ["ls", "get t4x"]);
  assert.equal(started[0]![0], "git");
});

test("Spectra actions allowed: spectra-doc returns one document", async () => {
  const { root, deps } = await spectraRepo();
  const { hc } = withSibling({ cwd: root });
  const r = await handleCmd(cmd({ action: "spectra-doc", target: "t4x", text: "active/add-x/proposal.md" }), hc, undefined, deps);
  assert.equal(r?.ok, true);
  assert.deepEqual(r && r.ok ? { ...(r.data as object), modifiedAt: 0 } : undefined, { ref: "active/add-x/proposal.md", text: "## Why", modifiedAt: 0 });
});

test("spectra-doc reports a refused reference as spectra_failed without running git", async () => {
  const { root, deps, started } = await spectraRepo();
  const { hc } = withSibling({ cwd: root });
  const r = await handleCmd(cmd({ action: "spectra-doc", target: "t4x", text: "active/../../x.md" }), hc, undefined, deps);
  assert.deepEqual(r, { type: "result", id: "x", ok: false, error: "spectra_failed", detail: "bad document reference", origin: "o1" });
  assert.deepEqual(started, []);
});

// ---------- tagged (non-Claude) launchers ----------

const CODEX_SET = parseLaunchers({
  launchers: [
    { id: "claude", label: "Claude Code", argv: ["claude"] },
    { id: "codex", label: "Codex", argv: ["codex"] },
  ],
});

function taggedHc(rows: HcTerminalRecord[], tagged: Record<string, string[]>) {
  const made = fakeHc();
  made.hc.ls = async () => {
    made.calls.push("ls");
    return [...lsFixture, ...rows];
  };
  made.hc.lsTagged = async (id) => {
    made.calls.push(`ls ${id}`);
    return (tagged[id] ?? []).map((a) => rows.find((r) => r.address === a)!);
  };
  return made;
}

test("Tagged Codex terminal allowed", async () => {
  const { hc, calls } = taggedHc([{ address: "t70", agent: null as unknown as string, state: "live" }], { codex: ["t70"] });
  const r = await handleCmd(cmd({ action: "send", target: "t70", text: "hi" }), hc, undefined, undefined, CODEX_SET);
  assert.equal(r?.ok, true);
  assert.deepEqual(calls, ["ls", "ls codex", "send t70 hi"]);
});

test("Tag of an unconfigured launcher refused", async () => {
  // t71 carries csr.launcher=gemini, but only codex is configured, so no filtered list names it.
  const { hc, calls } = taggedHc([{ address: "t71", agent: null as unknown as string, state: "live" }], {});
  const r = await handleCmd(cmd({ action: "read", target: "t71" }), hc, undefined, undefined, CODEX_SET);
  assert.equal(r && !r.ok && r.error, "target_not_allowed");
  assert.deepEqual(calls, ["ls", "ls codex"]);
});

test("A finished tagged terminal is refused", async () => {
  const { hc } = taggedHc([{ address: "t72", agent: null as unknown as string, state: "finished" }], { codex: ["t72"] });
  const r = await handleCmd(cmd({ action: "read", target: "t72" }), hc, undefined, undefined, CODEX_SET);
  assert.equal(r && !r.ok && r.error, "target_not_allowed");
});

test("Shell terminal still refused with a tagged launcher configured", async () => {
  const { hc, calls } = taggedHc([], {});
  const r = await handleCmd(cmd({ action: "send", target: "t2", text: "ls" }), hc, undefined, undefined, CODEX_SET);
  assert.equal(r && !r.ok && r.error, "target_not_allowed");
  assert.equal(calls.filter((c) => c.startsWith("send")).length, 0);
});

test("Built-in launchers: a claude-code target needs no labelled ls", async () => {
  const { hc, calls } = fakeHc();
  await handleCmd(cmd({ action: "read", target: "t4x" }), hc, undefined, undefined, parseLaunchers({}));
  assert.deepEqual(calls, ["ls", "read t4x"]);
});

test("close works on a tagged terminal", async () => {
  const { hc, calls } = taggedHc([{ address: "t70", agent: null as unknown as string, state: "live" }], { codex: ["t70"] });
  const r = await handleCmd(cmd({ action: "close", target: "t70" }), hc, undefined, undefined, CODEX_SET);
  assert.equal(r?.ok, true);
  assert.deepEqual(calls.at(-1), "close t70");
});

// ---------- create with a launcher ----------

function capturingSibling(rec: Partial<HcTerminalRecord>, set = CODEX_SET, extra: HcTerminalRecord[] = [], tagged: Record<string, string[]> = {}) {
  const f = taggedHc(extra, tagged);
  f.hc.get = async (t) => {
    f.calls.push(`get ${t}`);
    return { address: t, ...rec } as HcTerminalRecord;
  };
  const created: { cwd: string; name?: string; space?: string; prompt?: string; launcher?: string; argv?: string[] }[] = [];
  f.hc.create = async (cwd, name, space, prompt, launcher) => {
    created.push({ cwd, name, space, prompt, launcher: launcher?.id, argv: launcher?.argv });
    return { address: "t70" };
  };
  return { ...f, created, run: (c: Partial<CmdFrame>, deps?: Parameters<typeof handleCmd>[3]) => handleCmd(cmd({ action: "create", target: "t4x", ...c }), f.hc, undefined, deps, set) };
}

const MYAGENT = { foreground: { argv: ["claude"], cwd: "/Users/x/git/myAgent" }, labels: { "herdr.space": "spd42" } };

test("Codex session created", async () => {
  const s = capturingSibling(MYAGENT);
  const r = await s.run({ text: "refactor", launcher: "codex" });
  assert.deepEqual(r, { type: "result", id: "x", ok: true, data: { address: "t70" }, origin: "o1" });
  assert.deepEqual(s.created, [{ cwd: "/Users/x/git/myAgent", name: "refactor", space: "spd42", prompt: undefined, launcher: "codex", argv: ["codex"] }]);
});

test("Claude launcher with arguments", async () => {
  const set = parseLaunchers({ launchers: [{ id: "claude-opus", label: "Claude Opus", argv: ["claude", "--model", "opus"] }] });
  const s = capturingSibling(MYAGENT, set);
  await s.run({ text: "x", launcher: "claude-opus" });
  assert.deepEqual(s.created.map((c) => [c.launcher, c.argv]), [["claude-opus", ["claude", "--model", "opus"]]]);
});

test("Default launcher used", async () => {
  const set = parseLaunchers({ launchers: [{ id: "claude", label: "Claude Code", argv: ["claude"] }, { id: "codex", label: "Codex", argv: ["codex"] }], defaultLauncher: "codex" });
  const s = capturingSibling(MYAGENT, set);
  await s.run({});
  assert.deepEqual(s.created.map((c) => c.launcher), ["codex"]);
});

test("Unknown launcher refused", async () => {
  for (const launcher of ["bash", ["codex"], 1] as unknown[]) {
    const s = capturingSibling(MYAGENT);
    const r = await s.run({ launcher: launcher as string });
    assert.equal(r && !r.ok && r.error, "launcher_not_allowed");
    assert.equal(s.calls.filter((c) => c.startsWith("get")).length, 0);
    assert.deepEqual(s.created, []);
  }
});

test("Issue with a tagged launcher refused", async () => {
  const s = capturingSibling(MYAGENT);
  const { deps, started } = fakeIssueTool("https://github.com/fripig/myAgent.git");
  const r = await s.run({ issue: 12, launcher: "codex" }, deps);
  assert.equal(r && !r.ok && r.error, "launcher_not_allowed");
  assert.deepEqual(s.created, []);
  assert.deepEqual(started, []);
});

test("Issue without launcher uses Claude", async () => {
  const set = parseLaunchers({ launchers: [{ id: "codex", label: "Codex", argv: ["codex"] }], defaultLauncher: "codex" });
  const s = capturingSibling(MYAGENT, set);
  const { deps } = fakeIssueTool("https://github.com/fripig/myAgent.git");
  const r = await s.run({ issue: 12 }, deps);
  assert.equal(r?.ok, true);
  assert.equal(s.created.length, 1);
  assert.equal(s.created[0]!.launcher, "claude");
  assert.deepEqual(s.created[0]!.argv, ["claude"]);
  assert.equal(s.created[0]!.prompt, GITHUB_PROMPT_12);
});

test("Issue with an explicit Claude launcher keeps the prompt", async () => {
  const s = capturingSibling(MYAGENT);
  const { deps } = fakeIssueTool("https://github.com/fripig/myAgent.git");
  await s.run({ issue: 12, launcher: "claude" }, deps);
  assert.equal(s.created[0]!.prompt, GITHUB_PROMPT_12);
});

test("Cap reached counts tagged terminals", async () => {
  const claudes: HcTerminalRecord[] = Array.from({ length: 38 }, (_, i) => ({ address: `t${(i + 100).toString(36)}`, agent: "claude-code", state: "live" }));
  const codexes: HcTerminalRecord[] = [
    { address: "tc1", agent: null as unknown as string, state: "live" },
    { address: "tc2", agent: null as unknown as string, state: "live" },
  ];
  const f = fakeHc({ get: getWith({ cwd: "/a" }) });
  f.hc.ls = async () => [...claudes, ...codexes];
  f.hc.lsTagged = async (id) => (id === "codex" ? codexes : []);
  const r = await handleCmd(cmd({ action: "create", target: claudes[0]!.address }), f.hc, undefined, undefined, CODEX_SET);
  assert.equal(r && !r.ok && r.error, "session_limit");
  // 39 allowed terminals leave room for one more.
  f.hc.ls = async () => [...claudes, codexes[0]!];
  f.hc.lsTagged = async (id) => (id === "codex" ? [codexes[0]!] : []);
  const r2 = await handleCmd(cmd({ action: "create", target: claudes[0]!.address }), f.hc, undefined, undefined, CODEX_SET);
  assert.equal(r2?.ok, true);
});

test("Issue with a Claude launcher that has arguments keeps them and the prompt", async () => {
  const set = parseLaunchers({ launchers: [{ id: "claude-opus", label: "Claude Opus", argv: ["claude", "--model", "opus"] }] });
  const s = capturingSibling(MYAGENT, set);
  const { deps } = fakeIssueTool("https://github.com/fripig/myAgent.git");
  const r = await s.run({ issue: 12, launcher: "claude-opus", text: "#12 x" }, deps);
  assert.equal(r?.ok, true);
  assert.deepEqual(s.created.map((c) => [c.launcher, c.argv, c.name, c.prompt]), [["claude-opus", ["claude", "--model", "opus"], "#12 x", GITHUB_PROMPT_12]]);
});

// ---------- post-report ----------

/** Report deps whose reader finds no report, and a tool that records whether anything ran. */
function postDeps() {
  const started: string[][] = [];
  const tool: IssueDeps["tool"] = async (program, args) => (started.push([program, ...args]), { stdout: "", stderr: "", code: 0, timedOut: false, overflow: false });
  const reports = {
    reader: { read: async () => undefined, readAll: async () => ({}), hasSession: async () => true },
    posted: { get: () => undefined, record: async () => {} },
  };
  return { issues: { tool }, reports, started };
}

test("Action allowlist: Post-report allowed for a live local Claude Code target", async () => {
  const { hc } = fakeHc();
  const { issues, reports } = postDeps();
  const r = await handleCmd(cmd({ action: "post-report", target: "t4x", text: "41c4077e-0bfa-4794-b191-424c06fb41b1" }), hc, undefined, issues, undefined, undefined, reports);
  assert.notEqual(r && !r.ok && r.error, "action_not_allowed");
  assert.equal(r && !r.ok && r.error, "report_changed");
});

test("Target restricted to live local Claude Code terminals: Post-report for a shell refused", async () => {
  const { hc, calls } = fakeHc();
  const { issues, reports, started } = postDeps();
  const r = await handleCmd(cmd({ action: "post-report", target: "t2", text: "41c4077e-0bfa-4794-b191-424c06fb41b1" }), hc, undefined, issues, undefined, undefined, reports);
  assert.equal(r && !r.ok && r.error, "target_not_allowed");
  assert.deepEqual(calls, ["ls"]);
  assert.deepEqual(started, []);
});

// ---------- skills ----------

/** A home with one personal skill and a directory check reporting it, for the `dirs` argument. */
function skillsHome() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "skills-allow-")));
  mkdirSync(join(home, ".claude/skills/csr-report"), { recursive: true });
  writeFileSync(join(home, ".claude/skills/csr-report/SKILL.md"), "---\ndescription: End-of-task report\n---\n");
  return { home, dirs: { home, realDir: async () => undefined } };
}

test("Skills action allowed: skills lists the session's skills without the issues tool", async () => {
  const { home, dirs } = skillsHome();
  const { hc, calls } = withSibling({ cwd: join(home, "repo") });
  const r = await handleCmd(cmd({ action: "skills", target: "t4x" }), hc, undefined, undefined, undefined, dirs);
  assert.deepEqual(r, {
    type: "result",
    id: "x",
    ok: true,
    origin: "o1",
    data: {
      dir: join(home, "repo"),
      truncated: false,
      skills: [{ name: "csr-report", description: "End-of-task report", argumentHint: null, source: "personal", kind: "skill" }],
    },
  });
  assert.deepEqual(calls, ["ls", "get t4x"]);
});

test("skills reports skills_failed when the target has no directory", async () => {
  const { dirs } = skillsHome();
  const { hc } = fakeHc({ get: getWith({}) });
  const r = await handleCmd(cmd({ action: "skills", target: "t4x" }), hc, undefined, undefined, undefined, dirs);
  assert.deepEqual(r, { type: "result", id: "x", ok: false, error: "skills_failed", detail: "no working directory for target", origin: "o1" });
});

test("Skills for a shell refused: skills", async () => {
  const { dirs } = skillsHome();
  const { hc, calls } = fakeHc();
  const r = await handleCmd(cmd({ action: "skills", target: "t2" }), hc, undefined, undefined, undefined, dirs);
  assert.equal(r && !r.ok && r.error, "target_not_allowed");
  assert.deepEqual(calls, ["ls"]);
});
