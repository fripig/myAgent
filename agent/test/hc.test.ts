import { spawnSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, chmodSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CREATE_ACCOUNT_ARGV, createHc, execRunner, hcEnv, trimRead, HcFailure, type HcRunner, type RunOutput } from "../src/hc.ts";

const fixtures = new URL("./fixtures/", import.meta.url);

function fakeRunner(reply: Partial<RunOutput> | ((args: string[]) => Partial<RunOutput>)) {
  const calls: string[][] = [];
  const run: HcRunner = async (args) => {
    calls.push(args);
    const r = typeof reply === "function" ? reply(args) : reply;
    return { stdout: "", stderr: "", code: 0, timedOut: false, ...r };
  };
  return { run, calls };
}

test("ls parses terminals from hc ls --json", async () => {
  const stdout = readFileSync(new URL("hc-ls-waiting.json", fixtures), "utf8");
  const { run, calls } = fakeRunner({ stdout });
  const terminals = await createHc(run).ls();
  assert.deepEqual(calls, [["ls", "--json"]]);
  assert.equal(terminals.find((t) => t.address === "t4x")?.status, "blocked");
});

test("send passes the prompt after -- so it can never become a flag", async () => {
  const { run, calls } = fakeRunner({ stdout: "{}" });
  await createHc(run).send("t4x", "--force");
  assert.deepEqual(calls, [["send", "--json", "t4x", "--", "--force"]]);
});

test("keys, interrupt, get and read use fixed argv shapes", async () => {
  const { run, calls } = fakeRunner({ stdout: "{}" });
  const hc = createHc(run);
  await hc.keys("t4x", "1");
  await hc.interrupt("t4x");
  await hc.get("t4x");
  await hc.read("t4x");
  assert.deepEqual(calls, [
    ["keys", "--json", "t4x", "1"],
    ["interrupt", "--json", "t4x"],
    ["get", "--json", "t4x"],
    ["read", "--lines", "160", "t4x"],
  ]);
});

test("hc failures are reported, not fatal: non-zero exit becomes hc_failed with stderr cut to 500 characters", async () => {
  const { run } = fakeRunner({ code: 2, stderr: "x".repeat(2000) });
  await assert.rejects(createHc(run).read("t4x"), (err: unknown) => {
    assert.ok(err instanceof HcFailure);
    assert.equal(err.code, "hc_failed");
    assert.equal(err.detail.length, 500);
    return true;
  });
});

test("hc failures are reported, not fatal: a hanging hc is killed at the timeout and later calls still work", async () => {
  const dir = mkdtempSync(join(tmpdir(), "fake-hc-"));
  const slow = join(dir, "hc");
  writeFileSync(slow, '#!/bin/sh\nif [ "$1" = read ]; then sleep 5; fi\necho \'{"terminals":[]}\'\n');
  chmodSync(slow, 0o755);
  // 1 s, not less: the later `ls` gets the same budget to spawn /bin/sh, which took over 200 ms
  // under a loaded machine (issue #6). The production timeout is LIMITS.hcTimeoutMs (10 s).
  const hc = createHc(execRunner(slow), 1000);
  const started = Date.now();
  await assert.rejects(hc.read("t4x"), (err: unknown) => err instanceof HcFailure && /timed out after 1000 ms/.test(err.detail));
  assert.ok(Date.now() - started < 4000, "killed well before the 5 s sleep ends");
  assert.deepEqual(await hc.ls(), []);
});

test("Read output bounds: 5,000 lines are cut to the last 200", () => {
  const text = Array.from({ length: 5000 }, (_, i) => `line ${i + 1}`).join("\n") + "\n";
  const out = trimRead(text);
  const lines = out.trimEnd().split("\n");
  assert.equal(lines.length, 200);
  assert.equal(lines[0], "line 4801");
  assert.equal(lines.at(-1), "line 5000");
});

test("Read output bounds: output is cut to 64 KiB on a character boundary", () => {
  const text = "許".repeat(40_000); // 3 bytes each, one line
  const out = trimRead(text);
  assert.ok(Buffer.byteLength(out, "utf8") <= 64 * 1024);
  assert.ok(/^許+$/.test(out), "no broken characters at the cut");
});

test("hc runs without HC_* variables", () => {
  const env = hcEnv({ HC_TERMINAL_ID: "t4w", HC_SCOPE: "x", PATH: "/bin", HOME: "/h" });
  assert.deepEqual(env, { PATH: "/bin", HOME: "/h" });
});

test("events is not callable through the one-shot wrapper", async () => {
  const { run, calls } = fakeRunner({ stdout: "{}" });
  // @ts-expect-error -- only the typed methods exist; there is no generic call surface
  assert.equal(createHc(run).events, undefined);
  assert.equal(calls.length, 0);
});

// ---------- create (hc run with a fixed argv) ----------

const LOGIN = ["/bin/zsh", "-lc", 'exec claude "$@"', "csr"];

test("create runs claude through a login shell with the space label and name", async () => {
  const { run, calls } = fakeRunner({ stdout: '{"address":"t5a","agent":"zsh","state":"live"}' });
  const r = await createHc(run).create("/Users/x/git/myAgent", "fix login", "spd42");
  assert.deepEqual(r, { address: "t5a" });
  assert.deepEqual(calls, [
    ["run", "--bg", "--json", "--no-parent", "--cwd", "/Users/x/git/myAgent", "--label", "herdr.space=spd42", "--", ...LOGIN, "-n", "fix login"],
  ]);
});

test("create without name or space adds no -n and no --label", async () => {
  const { run, calls } = fakeRunner({ stdout: '{"address":"t5b"}' });
  await createHc(run).create("/a/b", undefined, undefined);
  assert.deepEqual(calls, [["run", "--bg", "--json", "--no-parent", "--cwd", "/a/b", "--", ...LOGIN]]);
});

test("create with a first prompt appends it as the last argv element, after the name or after csr", async () => {
  const { run, calls } = fakeRunner({ stdout: '{"address":"t5d"}' });
  const hc = createHc(run);
  await hc.create("/a/b", "#12 x", undefined, "請先用 `gh issue view 12` 讀取");
  await hc.create("/a/b", undefined, undefined, "請讀");
  assert.deepEqual(calls[0]!.slice(-4), ["csr", "-n", "#12 x", "請先用 `gh issue view 12` 讀取"]);
  assert.deepEqual(calls[1]!.slice(-2), ["csr", "請讀"]);
});

test("Shell injection in the name stays one argument", async () => {
  const evil = 'x"; rm -rf ~; echo "';
  const { run, calls } = fakeRunner({ stdout: '{"address":"t5c"}' });
  await createHc(run).create("/a/b", evil, undefined);
  const argv = calls[0]!;
  assert.deepEqual(argv.slice(-3), ["csr", "-n", evil]);
  assert.equal(argv.filter((a) => a.includes("rm -rf")).length, 1);
});

const BUILTIN = { id: "claude", label: "Claude Code", argv: ["claude"], claude: true };
const OPUS = { id: "claude-opus", label: "Claude Opus", argv: ["claude", "--model", "opus"], claude: true };
const CODEX = { id: "codex", label: "Codex", argv: ["codex"], claude: false };

test("create with the built-in launcher keeps today's argv exactly", async () => {
  const { run, calls } = fakeRunner({ stdout: '{"address":"t5a"}' });
  const hc = createHc(run);
  await hc.create("/Users/x/git/myAgent", "fix login", "spd42", undefined, BUILTIN);
  await hc.create("/Users/x/git/myAgent", "fix login", "spd42");
  assert.deepEqual(calls[0], calls[1]);
});

test("Claude launcher with arguments puts them after csr, before -n and the prompt", async () => {
  const { run, calls } = fakeRunner({ stdout: '{"address":"t5a"}' });
  await createHc(run).create("/a/b", "x", undefined, "請讀", OPUS);
  assert.deepEqual(calls[0], ["run", "--bg", "--json", "--no-parent", "--cwd", "/a/b", "--", ...LOGIN, "--model", "opus", "-n", "x", "請讀"]);
});

test("Session started under another account: CLAUDE_CONFIG_DIR from a fixed script, the folder as an argument", async () => {
  const { run, calls } = fakeRunner({ stdout: '{"address":"t5a"}' });
  const WORK = { id: "claude-work", label: "Claude Code（公司）", argv: ["claude"], claude: true, configDir: "/Users/x/.claude-work" };
  await createHc(run).create("/a/b", "修 bug", undefined, undefined, WORK);
  assert.deepEqual(calls[0], [
    "run", "--bg", "--json", "--no-parent", "--cwd", "/a/b", "--",
    "/bin/zsh", "-lc", 'export CLAUDE_CONFIG_DIR="$1"; shift; exec claude "$@"', "csr", "/Users/x/.claude-work", "-n", "修 bug",
  ]);
  // Extra arguments and the prompt follow the folder; a path with shell characters stays one argument.
  const odd = { ...WORK, argv: ["claude", "--model", "opus"], configDir: '/Users/x/a b"; rm -rf ~' };
  await createHc(run).create("/a/b", "x", undefined, "請讀", odd);
  assert.deepEqual(calls[1]!.slice(-7), ["csr", '/Users/x/a b"; rm -rf ~', "--model", "opus", "-n", "x", "請讀"]);
});

test("the account script really sets CLAUDE_CONFIG_DIR and passes the rest to claude unchanged", () => {
  // A fake `claude` first on PATH prints what it got; -c instead of -lc keeps the owner's profile out of the test.
  const bin = mkdtempSync(join(tmpdir(), "csr-claude-"));
  writeFileSync(join(bin, "claude"), '#!/bin/sh\nprintf "%s\\n" "$CLAUDE_CONFIG_DIR" "$@"\n');
  chmodSync(join(bin, "claude"), 0o755);
  const [shell, , script, zero] = CREATE_ACCOUNT_ARGV;
  const dir = '/Users/x/a b"; echo pwned';
  const r = spawnSync(shell, ["-c", script, zero, dir, "-n", "修 bug"], { encoding: "utf8", env: { PATH: `${bin}:/usr/bin:/bin`, CLAUDE_CONFIG_DIR: "/wrong" } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.split("\n").slice(0, 3), [dir, "-n", "修 bug"]);
  assert.doesNotMatch(r.stdout, /^pwned$/m);
});

test("Codex session created: generic exec with launcher and name labels", async () => {
  const { run, calls } = fakeRunner({ stdout: '{"address":"t70"}' });
  const r = await createHc(run).create("/Users/x/git/myAgent", "refactor", "spd42", undefined, CODEX);
  assert.deepEqual(r, { address: "t70" });
  assert.deepEqual(calls[0], [
    "run", "--bg", "--json", "--no-parent", "--cwd", "/Users/x/git/myAgent",
    "--label", "herdr.space=spd42", "--label", "csr.launcher=codex", "--label", "csr.name=refactor",
    "--", "/bin/zsh", "-lc", 'exec "$@"', "csr", "codex",
  ]);
});

test("tagged launcher without a name or space carries only the launcher label", async () => {
  const { run, calls } = fakeRunner({ stdout: '{"address":"t71"}' });
  await createHc(run).create("/a/b", undefined, undefined, undefined, { ...CODEX, argv: ["/opt/bin/codex", "--full-auto"] });
  assert.deepEqual(calls[0], [
    "run", "--bg", "--json", "--no-parent", "--cwd", "/a/b", "--label", "csr.launcher=codex",
    "--", "/bin/zsh", "-lc", 'exec "$@"', "csr", "/opt/bin/codex", "--full-auto",
  ]);
});

test("tagged launcher never receives the prompt", async () => {
  const { run } = fakeRunner({ stdout: '{"address":"t71"}' });
  await assert.rejects(createHc(run).create("/a/b", undefined, undefined, "請讀", CODEX), (err: unknown) => err instanceof HcFailure);
});

test("lsTagged lists terminals carrying csr.launcher=<id>", async () => {
  const { run, calls } = fakeRunner({ stdout: '{"terminals":[{"address":"t70","agent":null,"state":"live"}]}' });
  const terminals = await createHc(run).lsTagged("codex");
  assert.deepEqual(calls, [["ls", "--json", "--label", "csr.launcher=codex"]]);
  assert.deepEqual(terminals.map((t) => t.address), ["t70"]);
});

test("create fails with hc_failed when hc run prints no address", async () => {
  const { run } = fakeRunner({ stdout: '{"state":"live"}' });
  await assert.rejects(createHc(run).create("/a/b", undefined, undefined), (err: unknown) => {
    assert.ok(err instanceof HcFailure);
    assert.match(err.detail, /address/);
    return true;
  });
});

// ---------- close ----------

test("close runs kill then rm with fixed argv", async () => {
  const { run, calls } = fakeRunner((args) => ({ stdout: args[0] === "rm" ? '{"removed":"t55"}' : '{"state":"finished"}' }));
  await createHc(run).close("t55");
  assert.deepEqual(calls, [
    ["kill", "--json", "t55"],
    ["rm", "--json", "t55"],
  ]);
});

test("Kill fails: no rm, hc_failed with the stderr", async () => {
  const { run, calls } = fakeRunner({ code: 1, stderr: "no such terminal" });
  await assert.rejects(createHc(run).close("t55"), (err: unknown) => err instanceof HcFailure && err.detail === "no such terminal");
  assert.deepEqual(calls, [["kill", "--json", "t55"]]);
});
