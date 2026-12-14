import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { listSkills, parseFrontMatter } from "../src/skills.ts";

/** A fresh home and session directory under one temp folder. */
async function roots(): Promise<{ home: string; dir: string }> {
  const base = await mkdtemp(join(tmpdir(), "skills-"));
  const home = join(base, "home");
  const dir = join(base, "repo");
  await mkdir(home, { recursive: true });
  await mkdir(dir, { recursive: true });
  return { home, dir };
}

async function put(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

const fm = (lines: string) => `---\n${lines}\n---\n\nBody text that never leaves the host.\n`;

// ---------- Scenario: Personal and project skills listed ----------

test("List skills a session can invoke: personal and project skills listed, project first", async () => {
  const { home, dir } = await roots();
  await put(join(dir, ".claude/skills/deploy/SKILL.md"), fm("description: Ship it"));
  await put(join(home, ".claude/skills/csr-report/SKILL.md"), fm('name: csr-report\ndescription: "End-of-task report"'));
  const got = await listSkills(dir, home);
  assert.deepEqual(got, {
    dir,
    truncated: false,
    skills: [
      { name: "deploy", description: "Ship it", argumentHint: null, source: "project", kind: "skill" },
      { name: "csr-report", description: "End-of-task report", argumentHint: null, source: "personal", kind: "skill" },
    ],
  });
});

// ---------- Scenario: Project entry wins a name collision ----------

test("List skills a session can invoke: project command wins over a personal skill of the same name", async () => {
  const { home, dir } = await roots();
  await put(join(dir, ".claude/commands/deploy.md"), fm("description: project deploy"));
  await put(join(home, ".claude/skills/deploy/SKILL.md"), fm("description: personal deploy"));
  const got = await listSkills(dir, home);
  assert.deepEqual(got.skills, [{ name: "deploy", description: "project deploy", argumentHint: null, source: "project", kind: "command" }]);
});

// ---------- Scenario: Hidden and malformed entries ----------

test("List skills a session can invoke: hidden, dot-folder and no-front-matter entries; bad settings JSON", async () => {
  const { home, dir } = await roots();
  await put(join(home, ".claude/skills/internal/SKILL.md"), fm("description: hidden\nuser-invocable: false"));
  await put(join(home, ".claude/skills/.trash/SKILL.md"), fm("description: trash"));
  await put(join(home, ".claude/skills/plain/SKILL.md"), "# Plain\n\nNo front matter.\n");
  await put(join(home, ".claude/settings.json"), "{ not json");
  const got = await listSkills(dir, home);
  assert.deepEqual(got.skills, [{ name: "plain", description: null, argumentHint: null, source: "personal", kind: "skill" }]);
});

test("List skills a session can invoke: missing folders give an empty list", async () => {
  const { home, dir } = await roots();
  assert.deepEqual(await listSkills(dir, home), { dir, skills: [], truncated: false });
});

// ---------- Example: name and description resolution ----------

test("List skills a session can invoke: name and description resolution", async () => {
  const { home, dir } = await roots();
  await put(join(home, ".claude/skills/aws-review/SKILL.md"), fm('description: "Review AWS"'));
  await put(join(home, ".claude/commands/git/sync.md"), fm("argument-hint: [branch]"));
  await put(join(home, ".claude/skills/long/SKILL.md"), fm("description: >\n  a\n  b\nallowed-tools: Bash"));
  await put(join(home, ".claude/skills/wordy/SKILL.md"), fm(`description: ${"x".repeat(400)}`));
  const got = await listSkills(dir, home);
  const by = new Map(got.skills.map((s) => [s.name, s]));
  assert.deepEqual(by.get("aws-review"), { name: "aws-review", description: "Review AWS", argumentHint: null, source: "personal", kind: "skill" });
  assert.deepEqual(by.get("sync"), { name: "sync", description: null, argumentHint: "[branch]", source: "personal", kind: "command" });
  assert.equal(by.get("long")?.description, "a b");
  assert.equal(by.get("wordy")?.description, "x".repeat(300));
});

test("parseFrontMatter: quotes, literal block scalar, no closing line", () => {
  assert.deepEqual(parseFrontMatter("---\nname: 'x'\ndescription: |\n  one\n  two\n---\n"), { name: "x", description: "one two" });
  assert.deepEqual(parseFrontMatter("---\nname: x\n"), {});
  assert.deepEqual(parseFrontMatter("name: x\n"), {});
});

test("List skills a session can invoke: ordered by source then name", async () => {
  const { home, dir } = await roots();
  await put(join(home, ".claude/skills/zeta/SKILL.md"), fm("description: z"));
  await put(join(home, ".claude/commands/alpha.md"), fm("description: a"));
  await put(join(dir, ".claude/skills/mid/SKILL.md"), fm("description: m"));
  const got = await listSkills(dir, home);
  assert.deepEqual(got.skills.map((s) => `${s.source}/${s.name}`), ["project/mid", "personal/alpha", "personal/zeta"]);
});

test("List skills a session can invoke: symbolic links to skill folders are followed", async () => {
  const { home, dir } = await roots();
  const real = join(dirname(home), "store/linked");
  await put(join(real, "SKILL.md"), fm("description: via link"));
  await mkdir(join(home, ".claude/skills"), { recursive: true });
  await symlink(real, join(home, ".claude/skills/linked"));
  const got = await listSkills(dir, home);
  assert.deepEqual(got.skills.map((s) => s.name), ["linked"]);
});

test("List skills a session can invoke: at most 500 entries, then truncated", async () => {
  const { home, dir } = await roots();
  for (let i = 0; i < 502; i++) await put(join(home, `.claude/commands/c${String(i).padStart(3, "0")}.md`), "x");
  const got = await listSkills(dir, home);
  assert.equal(got.skills.length, 500);
  assert.equal(got.truncated, true);
  assert.equal(got.skills[499]!.name, "c499");
});

// ---------- Scenario: Only enabled plugins listed ----------

/** Registers plugins in the home's installed_plugins.json, each with a skills folder holding one skill. */
async function plugins(home: string, base: string, installs: Record<string, Record<string, unknown>>): Promise<void> {
  const reg: Record<string, unknown[]> = {};
  for (const [key, extra] of Object.entries(installs)) {
    const path = join(base, "cache", key.replace("@", "-"));
    await put(join(path, "skills/do/SKILL.md"), fm(`description: ${key}`));
    await put(join(path, "commands/run.md"), fm("argument-hint: <x>"));
    reg[key] = [{ scope: "user", installPath: path, version: "1.0.0", ...extra }];
  }
  await put(join(home, ".claude/plugins/installed_plugins.json"), JSON.stringify({ version: 2, plugins: reg }));
}

test("List skills a session can invoke: only enabled plugins listed; later settings file wins", async () => {
  const { home, dir } = await roots();
  await plugins(home, dirname(home), { "slack@claude-plugins-official": {}, "codex@openai-codex": {} });
  await put(join(home, ".claude/settings.json"), JSON.stringify({ enabledPlugins: { "slack@claude-plugins-official": true, "codex@openai-codex": true } }));
  await put(join(dir, ".claude/settings.local.json"), JSON.stringify({ enabledPlugins: { "codex@openai-codex": false } }));
  const got = await listSkills(dir, home);
  assert.deepEqual(got.skills, [
    { name: "slack:do", description: "slack@claude-plugins-official", argumentHint: null, source: "plugin", kind: "skill" },
    { name: "slack:run", description: null, argumentHint: "<x>", source: "plugin", kind: "command" },
  ]);
});

test("List skills a session can invoke: a project-scoped plugin counts only in its project", async () => {
  const { home, dir } = await roots();
  await plugins(home, dirname(home), { "here@m": { scope: "project", projectPath: dir }, "there@m": { scope: "project", projectPath: "/elsewhere" } });
  await put(join(dir, ".claude/settings.json"), JSON.stringify({ enabledPlugins: { "here@m": true, "there@m": true } }));
  const got = await listSkills(dir, home);
  assert.deepEqual(got.skills.map((s) => s.name), ["here:do", "here:run"]);
});

test("List skills a session can invoke: unreadable plugin registry lists no plugin", async () => {
  const { home, dir } = await roots();
  await put(join(home, ".claude/plugins/installed_plugins.json"), "[oops");
  await put(join(home, ".claude/settings.json"), JSON.stringify({ enabledPlugins: { "slack@x": true } }));
  await put(join(home, ".claude/skills/mine/SKILL.md"), fm("description: m"));
  const got = await listSkills(dir, home);
  assert.deepEqual(got.skills.map((s) => s.name), ["mine"]);
});

test("List skills a session can invoke: plugin prefix with a front-matter name (obsidian:defuddle)", async () => {
  const { home, dir } = await roots();
  const path = join(dirname(home), "cache/obsidian-skills/obsidian/1.0.0");
  await put(join(path, "skills/defuddle-cli/SKILL.md"), fm("name: defuddle\ndescription: Extract clean markdown"));
  await put(
    join(home, ".claude/plugins/installed_plugins.json"),
    JSON.stringify({ version: 2, plugins: { "obsidian@obsidian-skills": [{ scope: "user", installPath: path }] } }),
  );
  await put(join(home, ".claude/settings.json"), JSON.stringify({ enabledPlugins: { "obsidian@obsidian-skills": true } }));
  const got = await listSkills(dir, home);
  assert.deepEqual(got.skills, [{ name: "obsidian:defuddle", description: "Extract clean markdown", argumentHint: null, source: "plugin", kind: "skill" }]);
});
