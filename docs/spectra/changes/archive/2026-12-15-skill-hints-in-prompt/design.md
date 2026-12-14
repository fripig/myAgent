## Context

The prompt box (`<textarea id="prompt">` in the session panel) sends its text with `send`; the host agent passes it to `hc send`, so `/skill-name args` already reaches Claude Code. Nothing tells the owner which names exist. Claude Code itself finds them in fixed places on the host: personal `~/.claude/skills/<name>/SKILL.md` and `~/.claude/commands/*.md`, project `<dir>/.claude/skills` and `<dir>/.claude/commands`, and the `skills/` and `commands/` folders of installed plugins that are enabled. Only the host agent can read those files, so the list must come from the agent, the same way `spectra` lists a repository's changes on demand.

Constraints: the agent runs no program outside its allowlist; the dashboard is plain TypeScript with DOM-free logic in testable modules; the hub forwards only known `CmdFrame` fields, and `skills` needs only `target`.

## Goals / Non-Goals

**Goals:**

- One on-demand `skills` action that returns the invocable skills and slash commands for a session's directory.
- `/` autocomplete in the prompt box and a browsable skill panel, both only filling the prompt box.
- No cost for pages that never use the feature: nothing is added to snapshots.

**Non-Goals:**

- Claude Code built-in commands (`/clear`, `/compact`, `/model` …) and MCP prompts: they are not files on the host; out of scope.
- Skills from ancestor directories of the session directory, `--add-dir` folders, managed/enterprise settings, and plugin manifests that relocate `skills`/`commands`: out of scope; only the fixed folders below are scanned.
- Showing a skill's body or arguments documentation beyond `argument-hint`.
- Pushing list updates: the list refreshes only on page reload or the panel's refresh control.
- Adding skills to `Terminal` or `SnapshotFrame` (rejected, see Decisions).

## Decisions

### On-demand skills action instead of a snapshot field

The list is fetched by a new `skills` action when the owner first types `/` or opens the panel. A `Terminal.skills` field was rejected: snapshots are resent on every terminal change and stored by the hub, and a list of ~100 entries with descriptions per session would multiply that size for a feature used occasionally.

### Scan fixed folders with an injectable file system

`agent/src/skills.ts` exports `listSkills(dir, home, fs)` with a `SkillsFs` interface (`readdir`, `kind`, `readHead`, `readFile`) modelled on `RecapFs`; the default `nodeSkillsFs` follows symbolic links, and the tests write real files under a temporary folder so that link following is exercised too. Symbolic links ARE followed, because personal skills are commonly installed as links; this is acceptable because only front-matter `name`, `description` and `argument-hint` leave the host, each truncated.

### Plugin enablement from the registry and settings files

A plugin is included when `~/.claude/plugins/installed_plugins.json` lists it with an install path, and the last `enabledPlugins[<key>]` value found in `~/.claude/settings.json`, `<dir>/.claude/settings.json`, `<dir>/.claude/settings.local.json` (in that order) is `true`. Install entries with `scope: "project"` count only when their `projectPath` equals `<dir>`. Invocation names are `<plugin>:<name>` with `<plugin>` the key before `@`.

### Name collisions keep the nearest source

Order of precedence is project skills, project commands, personal skills, personal commands, then plugins. When two entries have the same invocation name, the earlier one is kept and the later dropped. The result is ordered by source group (`project`, `personal`, `plugin`) then by name.

### Dashboard matching lives in a pure skills module

`worker/src/dashboard/skills.ts` holds DOM-free functions: `slashQuery(text, caret)` (the query when the text is `/` plus non-space characters and the caret is at its end, else `null`), `matchSkills(list, query, limit)` (case-insensitive: prefix matches first, then substring matches, each by name; at most `limit`), and `fillPrompt(name)` (returns `/<name> `). `main.ts` only wires DOM events and the per-session cache.

### Autocomplete and panel replace the prompt text

Both picking paths set the prompt box to exactly `/<name> ` and place the caret at the end, mirroring "Change actions prepare commands in the prompt box", which replaces rather than inserts. Neither sends.

## Implementation Contract

**Agent behaviour.** `{ action: "skills", target }` for a live local Claude Code target replies `ok: true` with `data: { dir, skills, truncated }`, where each skill is `{ name, description, argumentHint, source, kind }`: `source` is `project`, `personal` or `plugin`; `kind` is `skill` or `command`; `description` and `argumentHint` are strings or `null`. Skill folders are the direct sub-folders (names not starting with `.`) holding `SKILL.md`; command files are `*.md` directly in `commands/` or one sub-folder below it. The name is front-matter `name` when it is a non-empty string, else the folder name (skill) or the file name without `.md` (command). An entry whose front matter sets `user-invocable: false` is left out. Description falls back to `null`. Front matter is read from the first 16384 bytes only; a file without front matter still lists with `description: null`. Missing folders, unreadable files and malformed JSON settings are skipped silently. `skills` is allowed without the `issues`/tool runner configuration. Failure: no working directory → `error: "skills_failed"`, detail `no working directory for target`.

**Limits** (all in `LIMITS`): `maxSkills` 500 entries (then `truncated: true`), `skillDescriptionMaxChars` 300, `skillHeadBytes` 16384, `skillsResultTimeoutMs` 15000 (estimate: a few hundred small reads; confirm by timing the scan on the MacBook during apply).

**Dashboard behaviour.** Typing in the prompt box so that `slashQuery` returns a query opens a list floating just above the box (so the box never moves and the list stays on screen when the box sits at the bottom of the page) with at most 8 matches showing name and description; ↑/↓ move the highlight, Enter or Tab fill, Esc or any non-matching text closes it; while the list is open Enter does not submit. A 「Skills」 button in the prompt actions opens a panel with a filter box, entries grouped 專案 / 個人 / Plugin, and a 重新整理 button; picking an entry fills the prompt box and closes the panel. The list is requested once per session (host + address) and cached for the page's life; while loading the list shows 載入中…, on failure 無法取得 skill 清單 with the error, and with zero entries 沒有可用的 skill.

**Acceptance.** `cd agent && npm test` passes with new `skills.test.ts` cases for each source, plugin enablement, collisions, `user-invocable: false`, truncation and the missing-directory error; `cd worker && npm test` passes with `skills.test.ts` covering `slashQuery`, `matchSkills` and `fillPrompt`; `npm run typecheck` passes; `demo/run.sh check` shows the autocomplete and panel with mock data.

**In scope:** shared protocol, agent scanner and dispatch, dashboard module, UI, styles, demo mock data, README mention. **Out of scope:** hub forwarding code (unchanged), snapshot format, built-in commands.

## Risks / Trade-offs

- [Claude Code's discovery rules change or include more places than scanned] → the panel is a hint, not authority; sending an unlisted `/name` still works. Non-goals list what is skipped.
- [Following symlinks reads outside `~/.claude`] → only three front-matter fields, truncated, are returned; file bodies never leave the host.
- [Large plugin sets exceed the timeout] → cap at 500 entries and read at most 16384 bytes per file.
- [Autocomplete captures Enter the owner meant to send] → it captures Enter only while the list is visible and has a highlighted match.

## Migration Plan

Deploy order: agent first (an older dashboard never sends `skills`), then the worker. An older agent answers `skills` with `action_not_allowed`; the dashboard shows that as the failure message. Rollback: redeploy the previous worker; the agent action is harmless when unused.

## Open Questions

(none)
