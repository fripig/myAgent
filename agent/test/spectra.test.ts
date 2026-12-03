import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, symlink, utimes, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTool, TOOL_STEPS, type ProcessRunner, type Tool, type ToolOutput } from "../src/issues.ts";
import { listSpectra, readSpectraDoc, parseCreatedAt, parseProposer, parseTaskProgress, resolveSpecDir, sortDocs, SpectraFailure, yamlScalar } from "../src/spectra.ts";

// ---------- 2.1 parsers ----------

test("Example: spec directory resolution", () => {
  const rows: [string | undefined, string, string | undefined][] = [
    [undefined, "openspec", undefined],
    ["spec_dir: docs/spectra  # where specs live", "docs/spectra", undefined],
    ['spec_dir: "docs/spectra"', "docs/spectra", undefined],
    ["spec_dir: [a, b]", "openspec", "notString"],
    ['spec_dir: ""', "openspec", "empty"],
    ["spec_dir: ../other", "openspec", "outside"],
    ["spec_dir: /etc", "openspec", "outside"],
  ];
  for (const [text, specDir, warning] of rows) {
    assert.deepEqual(resolveSpecDir("/r", text), warning ? { specDir, warning } : { specDir }, String(text));
  }
});

test("spec_dir key absent from an existing file falls back without a warning", () => {
  assert.deepEqual(resolveSpecDir("/r", "tdd: true\n"), { specDir: "openspec" });
});

test("spec_dir equal to the root itself is accepted, a sibling with the same prefix is outside", () => {
  assert.deepEqual(resolveSpecDir("/r", "spec_dir: ."), { specDir: "." });
  assert.deepEqual(resolveSpecDir("/r", "spec_dir: ../r2"), { specDir: "openspec", warning: "outside" });
  assert.deepEqual(resolveSpecDir("/r", "spec_dir: a/../b"), { specDir: "b" });
});

test("yamlScalar reads only top-level keys", () => {
  assert.equal(yamlScalar("  spec_dir: x\n", "spec_dir"), undefined);
  assert.equal(yamlScalar("spec_dir: 'a b'\n", "spec_dir"), "a b");
  assert.equal(yamlScalar("spec_dir: |\n  x\n", "spec_dir"), null);
});

test("Example: change fields — task progress", () => {
  assert.deepEqual(parseTaskProgress("- [x] a\n  - [ ] b\n```\n- [x] c\n```\n"), { complete: 1, total: 2 });
  assert.equal(parseTaskProgress("# Tasks\n\nnothing here\n"), null);
  assert.equal(parseTaskProgress(undefined), null);
});

test("task progress: tilde fences, X, other bullets, and a fence closed only by its own character", () => {
  assert.deepEqual(parseTaskProgress("* [X] a\n+ [ ] b\n~~~\n- [x] in\n```\n- [ ] still in\n~~~\n- [x] out\n"), { complete: 2, total: 3 });
  assert.deepEqual(parseTaskProgress("- [-] skipped\n- [x] done\n"), { complete: 1, total: 1 });
});

test("Example: change fields — proposer and creation date", () => {
  assert.equal(parseProposer("Fripig <a@b.c>"), "Fripig");
  assert.equal(parseProposer("<a@b.c>"), null);
  assert.equal(parseProposer(undefined), null);
  assert.equal(parseCreatedAt("2026-11-23T10:00:00Z"), "2026-11-23");
  assert.equal(parseCreatedAt("2026-11-23"), "2026-11-23");
  assert.equal(parseCreatedAt("yesterday"), null);
  assert.equal(parseCreatedAt("2026-11-23x"), null);
});

test("Example: change fields — document order", () => {
  assert.deepEqual(sortDocs(["notes.md", "tasks.md", "proposal.md", "specs/b/spec.md", "design.md", "specs/a/spec.md"]), [
    "proposal.md",
    "design.md",
    "tasks.md",
    "specs/a/spec.md",
    "specs/b/spec.md",
    "notes.md",
  ]);
});

// ---------- 2.2 listing ----------

const SHELL = ["/bin/zsh", "-lc", 'exec "$@"', "csr"];

async function tempRoot(): Promise<string> {
  return realpath(await mkdtemp(join(tmpdir(), "spectra-test-")));
}

async function put(path: string, text = ""): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, text);
}

/** A git stand-in: toplevel prints `root` (or fails), common dir prints `common` (or fails). */
function fakeGit(root: string | null, common: string | null = root === null ? null : join(root, ".git")) {
  const calls: { program: string; args: readonly string[]; cwd: string }[] = [];
  const tool: Tool = async (program, args, cwd) => {
    calls.push({ program, args, cwd });
    const out: ToolOutput = { stdout: "", stderr: "", code: 0, timedOut: false, overflow: false };
    if (args.includes("--show-toplevel")) return root === null ? { ...out, code: 128, stderr: "fatal: not a git repository" } : { ...out, stdout: root + "\n" };
    if (args.includes("--git-common-dir")) return common === null ? { ...out, code: 128 } : { ...out, stdout: common + "\n" };
    return { ...out, code: 1 };
  };
  return { tool, calls };
}

test("both new git steps run through the fixed login shell with the design's exact argv", async () => {
  const calls: string[][] = [];
  const run: ProcessRunner = async (argv) => {
    calls.push(argv);
    return { stdout: "", stderr: "", code: 0, timedOut: false, overflow: false };
  };
  const tool = createTool(run);
  await tool(...TOOL_STEPS.root, "/d");
  await tool(...TOOL_STEPS.commonDir, "/r");
  assert.deepEqual(calls, [
    [...SHELL, "git", "rev-parse", "--show-toplevel"],
    [...SHELL, "git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
  ]);
});

test("Scenario: Changes listed in three groups", async () => {
  const r = await tempRoot();
  await put(join(r, ".spectra.yaml"), "spec_dir: docs/spectra\n");
  await mkdir(join(r, "docs/spectra/changes/add-x"), { recursive: true });
  await mkdir(join(r, "docs/spectra/changes/archive/2026-11-01-old"), { recursive: true });
  await mkdir(join(r, ".git/spectra-app/changes/draft-y"), { recursive: true });
  const { tool, calls } = fakeGit(r);
  const data = await listSpectra(r, tool);
  assert.equal(data.root, r);
  assert.equal(data.specDir, "docs/spectra");
  assert.equal(data.warning, undefined);
  assert.equal(data.truncated, false);
  assert.deepEqual(data.active.map((c) => c.name), ["add-x"]);
  assert.deepEqual(data.archived.map((c) => c.name), ["2026-11-01-old"]);
  assert.deepEqual(data.parked.map((c) => c.name), ["draft-y"]);
  assert.deepEqual(calls.map((c) => c.cwd), [r, r]);
});

test("Scenario: Not a repository", async () => {
  const { tool } = fakeGit(null);
  await assert.rejects(listSpectra("/nowhere", tool), (e: unknown) => e instanceof SpectraFailure && e.detail === "not a git repository");
});

test("Scenario: Not a repository — reads no file", async () => {
  const dir = await tempRoot();
  await put(join(dir, ".spectra.yaml"), "spec_dir: docs/spectra\n");
  await mkdir(join(dir, "docs/spectra/changes/add-x"), { recursive: true });
  const { tool, calls } = fakeGit(null);
  await assert.rejects(listSpectra(dir, tool), (e: unknown) => e instanceof SpectraFailure && e.detail === "not a git repository");
  // Only the toplevel step ran: the common-dir step and every file read come after it.
  assert.deepEqual(calls.map((c) => c.args), [["rev-parse", "--show-toplevel"]]);
});

test("a hung or flooding git is reported as such, not as a missing repository", async () => {
  const out = { stdout: "", stderr: "", code: null, timedOut: false, overflow: false };
  const hung: Tool = async () => ({ ...out, timedOut: true });
  const flood: Tool = async () => ({ ...out, overflow: true });
  await assert.rejects(listSpectra("/d", hung), (e: unknown) => e instanceof SpectraFailure && e.detail === "git timed out after 12000 ms");
  await assert.rejects(listSpectra("/d", flood), (e: unknown) => e instanceof SpectraFailure && e.detail === "git output exceeded 1048576 bytes");
  await assert.rejects(readSpectraDoc("/d", "active/a/proposal.md", hung), (e: unknown) => e instanceof SpectraFailure && e.detail === "git timed out after 12000 ms");
});

test("Scenario: Worktree finds the main repository's parked changes", async () => {
  const main = await tempRoot();
  const wt = join(main, ".claude/worktrees/a");
  await mkdir(join(wt, "openspec/changes"), { recursive: true });
  await mkdir(join(main, ".git/spectra-app/changes/parked-one"), { recursive: true });
  const { tool, calls } = fakeGit(wt, join(main, ".git"));
  const data = await listSpectra(wt, tool);
  assert.equal(data.specDir, "openspec");
  assert.deepEqual(data.parked.map((c) => c.name), ["parked-one"]);
  assert.deepEqual(calls[1]!.args, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  assert.equal(calls[1]!.cwd, wt);
});

test("missing group folders and a failing common-dir step give empty groups", async () => {
  const r = await tempRoot();
  const { tool } = fakeGit(r, null);
  const data = await listSpectra(r, tool);
  assert.deepEqual([data.active, data.parked, data.archived], [[], [], []]);
});

test("spec_dir warning is passed on", async () => {
  const r = await tempRoot();
  await put(join(r, ".spectra.yaml"), "spec_dir: ../elsewhere\n");
  const data = await listSpectra(r, fakeGit(r).tool);
  assert.equal(data.specDir, "openspec");
  assert.equal(data.warning, "outside");
});

test("Example: change fields — read from the change folder", async () => {
  const r = await tempRoot();
  const c = join(r, "openspec/changes/add-x");
  await put(join(c, "tasks.md"), "- [x] a\n  - [ ] b\n```\n- [x] c\n```\n");
  await put(join(c, ".openspec.yaml"), "schema: spec-driven\ncreated: 2026-11-23T10:00:00Z\ncreated_by: Fripig <a@b.c>\n");
  for (const p of ["notes.md", "proposal.md", "specs/b/spec.md", "design.md", "specs/a/spec.md"]) await put(join(c, p), "x");
  await put(join(c, "image.png"), "png");
  const t1 = new Date("2026-11-20T00:00:00Z");
  const t2 = new Date("2026-11-25T00:00:00Z");
  for (const p of ["notes.md", "proposal.md", "specs/b/spec.md", "design.md", "tasks.md"]) await utimes(join(c, p), t1, t1);
  await utimes(join(c, "specs/a/spec.md"), t2, t2);
  await utimes(join(c, "image.png"), new Date("2026-12-01T00:00:00Z"), new Date("2026-12-01T00:00:00Z"));
  const bare = join(r, "openspec/changes/bare");
  await put(join(bare, ".openspec.yaml"), "created: yesterday\n");
  await put(join(bare, "image.png"), "png");

  const data = await listSpectra(r, fakeGit(r).tool);
  const byName = Object.fromEntries(data.active.map((ch) => [ch.name, ch]));
  assert.deepEqual(byName["add-x"], {
    name: "add-x",
    progress: { complete: 1, total: 2 },
    proposer: "Fripig",
    createdAt: "2026-11-23",
    modifiedAt: t2.getTime(),
    docs: ["proposal.md", "design.md", "tasks.md", "specs/a/spec.md", "specs/b/spec.md", "notes.md"],
  });
  assert.deepEqual(byName["bare"], { name: "bare", progress: null, proposer: null, createdAt: null, modifiedAt: null, docs: [] });
});

test("active skips its archive folder; symlinked folders are not followed and symlinked files are not listed", async () => {
  const r = await tempRoot();
  const outside = await tempRoot();
  await put(join(outside, "secret/proposal.md"), "secret");
  await mkdir(join(r, "openspec/changes/archive"), { recursive: true });
  await mkdir(join(r, "openspec/changes/real"), { recursive: true });
  await symlink(join(outside, "secret"), join(r, "openspec/changes/linked"));
  await symlink(join(outside, "secret"), join(r, "openspec/changes/real/specs"));
  await symlink(join(outside, "secret/proposal.md"), join(r, "openspec/changes/real/linked.md"));
  const data = await listSpectra(r, fakeGit(r).tool);
  assert.deepEqual(data.active.map((c) => c.name), ["real"]);
  assert.deepEqual(data.active[0]!.docs, []);
});

test("Scenario: Large archive truncated", async () => {
  const r = await tempRoot();
  for (const n of ["a1", "a2", "a3"]) await mkdir(join(r, "openspec/changes", n), { recursive: true });
  await Promise.all(Array.from({ length: 1200 }, (_, i) => mkdir(join(r, "openspec/changes/archive", `old-${String(i).padStart(4, "0")}`), { recursive: true })));
  const data = await listSpectra(r, fakeGit(r).tool);
  assert.equal(data.active.length, 3);
  assert.equal(data.archived.length, 997);
  assert.equal(data.truncated, true);
});

test("documents per change are capped at 100 and mark the listing truncated", async () => {
  const r = await tempRoot();
  const c = join(r, "openspec/changes/many");
  await Promise.all(Array.from({ length: 105 }, (_, i) => put(join(c, `n${String(i).padStart(3, "0")}.md`), "x")));
  const data = await listSpectra(r, fakeGit(r).tool);
  assert.equal(data.active[0]!.docs.length, 100);
  assert.equal(data.truncated, true);
});

// ---------- 2.3 one document ----------

async function docTree() {
  const r = await tempRoot();
  const outside = await tempRoot();
  await put(join(outside, "notes.md"), "private");
  await put(join(r, ".spectra.yaml"), "spec_dir: docs/spectra\n");
  const c = join(r, "docs/spectra/changes/add-x");
  await put(join(c, "proposal.md"), "## Why");
  await put(join(c, "specs/a/spec.md"), "spec a");
  await put(join(c, "huge.md"), "x".repeat(300000));
  await put(join(c, ".openspec.yaml"), "created: 2026-11-23\n");
  await symlink(join(outside, "notes.md"), join(c, "leak.md"));
  await put(join(r, "docs/spectra/changes/archive/2026-11-01-old/tasks.md"), "- [x] done");
  await put(join(r, ".git/spectra-app/changes/draft-y/proposal.md"), "parked");
  return { r, ...fakeGit(r) };
}

test("Scenario: Proposal read", async () => {
  const { r, tool } = await docTree();
  const doc = await readSpectraDoc(r, "active/add-x/proposal.md", tool);
  assert.equal(doc.ref, "active/add-x/proposal.md");
  assert.equal(doc.text, "## Why");
  assert.equal(typeof doc.modifiedAt, "number");
});

test("Scenario: Symlink out of the changes folder refused", async () => {
  const { r, tool } = await docTree();
  await assert.rejects(readSpectraDoc(r, "active/add-x/leak.md", tool), (e: unknown) => e instanceof SpectraFailure && e.detail === "document outside changes folder");
});

test("Example: reference checks", async () => {
  const { r, tool } = await docTree();
  const rows: [string, string][] = [
    ["active/add-x/specs/a/spec.md", "spec a"],
    ["archived/2026-11-01-old/tasks.md", "- [x] done"],
    ["parked/draft-y/proposal.md", "parked"],
  ];
  for (const [ref, text] of rows) assert.equal((await readSpectraDoc(r, ref, tool)).text, text, ref);
  const refused: [string, string][] = [
    ["active/../../../.ssh/id_rsa.md", "bad document reference"],
    ["active/add-x/.openspec.yaml", "bad document reference"],
    ["active/archive/old/proposal.md", "bad document reference"],
    ["specs/a/spec.md", "bad document reference"],
    ["active/add-x/missing.md", "document not found"],
    ["active/add-x/huge.md", "document too large"],
  ];
  for (const [ref, detail] of refused) {
    await assert.rejects(readSpectraDoc(r, ref, tool), (e: unknown) => e instanceof SpectraFailure && e.detail === detail, ref);
  }
});

test("a refused reference runs no git and reads no file", async () => {
  const bad: unknown[] = [
    undefined,
    42,
    "active/add-x/a\u0000.md",
    "active\\add-x\\proposal.md",
    "active//proposal.md",
    "active/./x/proposal.md",
    "active/add-x",
    "active/add-x/",
    "active/add-x/proposal.MD.txt",
    `active/add-x/${"a".repeat(512)}.md`,
  ];
  for (const ref of bad) {
    const { tool, calls } = fakeGit("/should/not/run");
    await assert.rejects(readSpectraDoc("/d", ref, tool), (e: unknown) => e instanceof SpectraFailure && e.detail === "bad document reference", String(ref));
    assert.equal(calls.length, 0, String(ref));
  }
});

test("parked document without a git common dir is not found", async () => {
  const r = await tempRoot();
  await expectNotFound(readSpectraDoc(r, "parked/draft-y/proposal.md", fakeGit(r, null).tool));
});

test("a folder named like a document is not found", async () => {
  const r = await tempRoot();
  await mkdir(join(r, "openspec/changes/add-x/dir.md"), { recursive: true });
  await expectNotFound(readSpectraDoc(r, "active/add-x/dir.md", fakeGit(r).tool));
});

async function expectNotFound(p: Promise<unknown>) {
  await assert.rejects(p, (e: unknown) => e instanceof SpectraFailure && e.detail === "document not found");
}
