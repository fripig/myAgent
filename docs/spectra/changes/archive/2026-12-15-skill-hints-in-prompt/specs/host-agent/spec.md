## MODIFIED Requirements

### Requirement: Action allowlist

The host agent SHALL execute only the actions `list`, `read`, `send`, `key`, `interrupt`, `watch`, `unwatch`, `mouse`, `create`, `close`, `issues`, `spectra`, `spectra-doc`, `post-report`, and `skills`, and SHALL answer any other action with `error: "action_not_allowed"`. It SHALL invoke no `hc` subcommand other than `ls`, `events`, `get`, `read`, `send`, `keys`, `interrupt`, `run`, `kill`, `rm`, and `connect`, passing arguments as an argv array, SHALL never pass `--force` to `hc send`, and SHALL invoke `hc run` only with the fixed argv defined in "Create a Claude Code session beside an existing one". Over an `hc connect` connection it SHALL call only the methods `hello` and `terminal.attach`. Outside `hc`, it SHALL start no program other than `/bin/zsh -lc 'exec "$@"' csr <program> …` with `<program>` one of `git`, `gh`, `glab` and the arguments fixed in "List assigned issues for a session's repository", "List Spectra changes for a session's repository" and "Post a session report to its issue".

#### Scenario: Disallowed action

- **WHEN** the agent receives `{ "type": "cmd", "id": "x", "action": "exec", "text": "ls" }`
- **THEN** it replies `{ "type": "result", "id": "x", "ok": false, "error": "action_not_allowed" }` and runs no `hc` command and no tool

#### Scenario: Connect is used only to attach

- **WHEN** the agent opens a watch stream for `t4x`
- **THEN** the only JSON-RPC methods it sends on that `hc connect` connection are `hello` and `terminal.attach`

#### Scenario: Spectra actions allowed

- **WHEN** the agent receives `spectra` or `spectra-doc` for a live local Claude Code target
- **THEN** it does not reply `action_not_allowed`

#### Scenario: Post-report allowed

- **WHEN** the agent receives `post-report` for a live local Claude Code target
- **THEN** it does not reply `action_not_allowed`

#### Scenario: Skills action allowed

- **WHEN** the agent receives `skills` for a live local Claude Code target on a host with no `issues` tool configuration
- **THEN** it does not reply `action_not_allowed`

### Requirement: Target restricted to live local Claude Code terminals

Before every `read`, `send`, `key`, `interrupt`, `create` without `cwd`, `close`, `issues`, `spectra`, `spectra-doc`, `post-report`, or `skills`, the host agent SHALL run `hc ls --json` and SHALL proceed only if `target` matches `^t[0-9a-z]+$` and names a terminal with `state` equal to `live` that either has `agent` equal to `claude-code` or appears in `hc ls --json --label csr.launcher=<id>` for the id of a tagged launcher in the host's config; otherwise it SHALL reply with `error: "target_not_allowed"`. A `create` that carries a `cwd` field SHALL skip this check and SHALL be checked as described in "Create a Claude Code session beside an existing one".

#### Scenario: Shell terminal refused

- **WHEN** the agent receives a `send` for target `t2` and `hc ls --json` lists `t2` with `agent` `zsh`
- **THEN** it replies with `error: "target_not_allowed"` and does not run `hc send`

#### Scenario: Closing a shell refused

- **WHEN** the agent receives a `close` for target `t2` and `hc ls --json` lists `t2` with `agent` `zsh`
- **THEN** it replies with `error: "target_not_allowed"` and does not run `hc kill` or `hc rm`

#### Scenario: Create beside a shell refused

- **WHEN** the agent receives a `create` for target `t2` and `hc ls --json` lists `t2` with `agent` `zsh`
- **THEN** it replies with `error: "target_not_allowed"` and does not run `hc run`

#### Scenario: Issues for a shell refused

- **WHEN** the agent receives an `issues` for target `t2` and `hc ls --json` lists `t2` with `agent` `zsh`
- **THEN** it replies with `error: "target_not_allowed"` and runs no `git`, `gh` or `glab`

#### Scenario: Spectra for a shell refused

- **WHEN** the agent receives a `spectra` or `spectra-doc` for target `t2` and `hc ls --json` lists `t2` with `agent` `zsh`
- **THEN** it replies with `error: "target_not_allowed"`, runs no `git` and reads no file

#### Scenario: Tagged Codex terminal allowed

- **WHEN** the config has a tagged launcher `codex`, `hc ls --json` lists `t70` with `agent` null and `state` `live`, `hc ls --json --label csr.launcher=codex` lists `t70`, and the agent receives a `send` for `t70`
- **THEN** it runs `hc send` for `t70`

#### Scenario: Tag of an unconfigured launcher refused

- **WHEN** `t71` carries the label `csr.launcher=gemini` but the config has no launcher `gemini`, and the agent receives a `read` for `t71`
- **THEN** it replies with `error: "target_not_allowed"`

#### Scenario: Create with a directory skips the target check

- **WHEN** the agent receives `{ "action": "create", "cwd": "/Users/x/git/myAgent" }` with no `target` and that directory exists
- **THEN** it does not reply `target_not_allowed` and continues with the `create` checks

#### Scenario: Post-report for a shell refused

- **WHEN** the agent receives a `post-report` for target `t2` and `hc ls --json` lists `t2` with `agent` `zsh`
- **THEN** it replies with `error: "target_not_allowed"` and runs no `git`, `gh` or `glab`

##### Example: target checks

| target | hc ls entry | Result |
| ------ | ----------- | ------ |
| `t4x` | agent `claude-code`, state `live` | allowed |
| `t2` | agent `zsh`, state `live` | `target_not_allowed` |
| `macmini/t1` | agent `claude-code`, state `live` (seen over the machine link) | `target_not_allowed` |
| `t70` | agent null, state `live`, listed under `csr.launcher=codex` with `codex` configured | allowed |
| `t9z` | not listed | `target_not_allowed` |
| `t4w; rm -rf ~` | (pattern fails) | `target_not_allowed` |

## ADDED Requirements

### Requirement: List skills a session can invoke

For `skills`, after the target check, the host agent SHALL take the directory `<dir>` as in `create` (from `hc get --json <target>`) and the home directory `<home>` of the user it runs as, and SHALL reply `ok: true` with `data: { "dir", "skills", "truncated" }`. Each entry of `skills` SHALL be `{ "name", "description", "argumentHint", "source", "kind" }` with `source` one of `project`, `personal`, `plugin`, `kind` one of `skill`, `command`, and `description` and `argumentHint` each a string of at most 300 characters or `null`.

It SHALL scan, in this precedence order: project skills `<dir>/.claude/skills`, project commands `<dir>/.claude/commands`, personal skills `<home>/.claude/skills`, personal commands `<home>/.claude/commands`, then each enabled plugin's `<installPath>/skills` and `<installPath>/commands`. A skill is a direct sub-folder, whose name does not start with `.`, holding a `SKILL.md` file; a command is a `.md` file directly in a commands folder or in one of its direct sub-folders. The entry's name SHALL be the front-matter `name` when it is a non-empty string, otherwise the skill's folder name or the command's file name without `.md`; a plugin entry's name SHALL be prefixed with `<plugin>:`, where `<plugin>` is the plugin key before `@`. Front matter SHALL be read from the first 16384 bytes of the file, between a first line `---` and the next line `---`; `description` and `argumentHint` come from the `description` and `argument-hint` keys, quotes removed and folded block scalars (`>` or `|`) joined with single spaces. An entry whose front matter sets `user-invocable: false` SHALL be left out. When two entries have the same name, only the earlier one in precedence order SHALL be kept.

A plugin SHALL count as enabled when `<home>/.claude/plugins/installed_plugins.json` lists its key with an `installPath` (an entry with `scope` `project` only when its `projectPath` equals `<dir>`) and the last `enabledPlugins[<key>]` value found in `<home>/.claude/settings.json`, `<dir>/.claude/settings.json`, then `<dir>/.claude/settings.local.json` is `true`.

The reply SHALL order entries by source (`project`, `personal`, `plugin`) and then by name, SHALL keep at most 500 entries with `truncated: true` when any was dropped, and SHALL return no file content other than the three front-matter values. Missing folders, unreadable files and settings or registry files that are not valid JSON SHALL be skipped without failing the action. The action SHALL start no program other than the `hc get` already used for the directory, and SHALL NOT require the `issues` tool configuration. It SHALL reply `error: "skills_failed"` with detail `no working directory for target` when the directory is missing.

#### Scenario: Personal and project skills listed

- **WHEN** `<dir>/.claude/skills/deploy/SKILL.md` has front matter `description: Ship it` and `<home>/.claude/skills/csr-report/SKILL.md` has `name: csr-report` and `description: "End-of-task report"`
- **THEN** the reply lists `{ "name": "deploy", "description": "Ship it", "source": "project", "kind": "skill" }` before `{ "name": "csr-report", "description": "End-of-task report", "source": "personal", "kind": "skill" }`

#### Scenario: Only enabled plugins listed

- **WHEN** `installed_plugins.json` lists `slack@claude-plugins-official` and `codex@openai-codex`, `<home>/.claude/settings.json` has `enabledPlugins` `{ "slack@claude-plugins-official": true, "codex@openai-codex": true }`, and `<dir>/.claude/settings.local.json` has `{ "enabledPlugins": { "codex@openai-codex": false } }`
- **THEN** the reply lists entries of the `slack` plugin named `slack:<name>` and none of the `codex` plugin

#### Scenario: Project entry wins a name collision

- **WHEN** both `<dir>/.claude/commands/deploy.md` and `<home>/.claude/skills/deploy/SKILL.md` exist
- **THEN** the reply holds one `deploy` entry, with `source` `project` and `kind` `command`

#### Scenario: Hidden and malformed entries

- **WHEN** `<home>/.claude/skills/internal/SKILL.md` sets `user-invocable: false`, `<home>/.claude/skills/.trash/` holds a `SKILL.md`, `<home>/.claude/skills/plain/SKILL.md` has no front matter, and `<home>/.claude/settings.json` is not valid JSON
- **THEN** the reply lists `plain` with `description: null`, lists neither `internal` nor `.trash`, and is `ok: true`

#### Scenario: No working directory

- **WHEN** `hc get --json <target>` reports no directory for the target
- **THEN** the agent replies `error: "skills_failed"` with detail `no working directory for target` and reads no skill file

##### Example: name and description resolution

| File | Front matter | Entry |
| ---- | ------------ | ----- |
| `<home>/.claude/skills/aws-review/SKILL.md` | `description: "Review AWS"` | name `aws-review`, description `Review AWS` |
| `<home>/.claude/commands/git/sync.md` | `argument-hint: [branch]` | name `sync`, argumentHint `[branch]`, kind `command` |
| `<installPath>/skills/defuddle/SKILL.md` of `obsidian@obsidian-skills` | `name: defuddle` | name `obsidian:defuddle`, source `plugin` |
| `<home>/.claude/skills/long/SKILL.md` | `description: >` then two indented lines `a` and `b` | description `a b` |
| any skill | description of 400 characters | description cut to its first 300 characters |
