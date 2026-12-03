## MODIFIED Requirements

### Requirement: Action allowlist

The host agent SHALL execute only the actions `list`, `read`, `send`, `key`, `interrupt`, `watch`, `unwatch`, `mouse`, `create`, `close`, `issues`, `spectra`, and `spectra-doc`, and SHALL answer any other action with `error: "action_not_allowed"`. It SHALL invoke no `hc` subcommand other than `ls`, `events`, `get`, `read`, `send`, `keys`, `interrupt`, `run`, `kill`, `rm`, and `connect`, passing arguments as an argv array, SHALL never pass `--force` to `hc send`, and SHALL invoke `hc run` only with the fixed argv defined in "Create a Claude Code session beside an existing one". Over an `hc connect` connection it SHALL call only the methods `hello` and `terminal.attach`. Outside `hc`, it SHALL start no program other than `/bin/zsh -lc 'exec "$@"' csr <program> …` with `<program>` one of `git`, `gh`, `glab` and the arguments fixed in "List assigned issues for a session's repository" and "List Spectra changes for a session's repository".

#### Scenario: Disallowed action

- **WHEN** the agent receives `{ "type": "cmd", "id": "x", "action": "exec", "text": "ls" }`
- **THEN** it replies `{ "type": "result", "id": "x", "ok": false, "error": "action_not_allowed" }` and runs no `hc` command and no tool

#### Scenario: Connect is used only to attach

- **WHEN** the agent opens a watch stream for `t4x`
- **THEN** the only JSON-RPC methods it sends on that `hc connect` connection are `hello` and `terminal.attach`

#### Scenario: Spectra actions allowed

- **WHEN** the agent receives `spectra` or `spectra-doc` for a live local Claude Code target
- **THEN** it does not reply `action_not_allowed`

---
### Requirement: Target restricted to live local Claude Code terminals

Before every `read`, `send`, `key`, `interrupt`, `create`, `close`, `issues`, `spectra`, or `spectra-doc`, the host agent SHALL run `hc ls --json` and SHALL proceed only if `target` matches `^t[0-9a-z]+$` and names a terminal with `agent` equal to `claude-code` and `state` equal to `live`; otherwise it SHALL reply with `error: "target_not_allowed"`.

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

##### Example: target checks

| target | hc ls entry | Result |
| ------ | ----------- | ------ |
| `t4x` | agent `claude-code`, state `live` | allowed |
| `t2` | agent `zsh`, state `live` | `target_not_allowed` |
| `macmini/t1` | agent `claude-code`, state `live` (seen over the machine link) | `target_not_allowed` |
| `t9z` | not listed | `target_not_allowed` |
| `t4w; rm -rf ~` | (pattern fails) | `target_not_allowed` |

## ADDED Requirements

### Requirement: List Spectra changes for a session's repository

For `spectra`, after the target check, the host agent SHALL take the directory as in `create` (from `hc get --json <target>`) and SHALL run, through the same fixed login-shell runner, timeout (12000 ms) and stdout cap (1048576 bytes) as `issues`:

1. `git rev-parse --show-toplevel` in the directory → root;
2. `git rev-parse --path-format=absolute --git-common-dir` in root → common dir; on failure the parked group is empty.

It SHALL resolve the spec directory from the top-level `spec_dir` plain scalar of `<root>/.spectra.yaml` (quotes and a trailing ` # comment` removed): absent file or key → `openspec` with no warning; a value that is not a plain scalar → `openspec` with `warning: "notString"`; empty → `openspec` with `warning: "empty"`; absolute or resolving outside root → `openspec` with `warning: "outside"`. It SHALL list change folders in three groups: `active` = sub-folders of `<spec dir>/changes` except `archive`; `archived` = sub-folders of `<spec dir>/changes/archive`; `parked` = sub-folders of `<common dir>/spectra-app/changes`. A missing group folder SHALL give an empty group. For each change it SHALL reply `{ "name", "progress", "proposer", "createdAt", "modifiedAt", "docs" }`: `progress` = `{ complete, total }` counted from `tasks.md` checkbox lines (`-`, `*` or `+`, then `[ ]`, `[x]` or `[X]`, leading spaces allowed) outside fenced code blocks (opened by ``` or ~~~ and closed by the same character), or `null` when none count; `proposer` = the `created_by` value of `.openspec.yaml` before any `<`, trimmed, or `null`; `createdAt` = the `YYYY-MM-DD` prefix of its `created` value when followed by end or `T`, else `null`; `docs` = every `.md` file under the change folder as a path relative to it, ordered `proposal.md`, `design.md`, `tasks.md`, then paths under `specs/`, then the rest, each part alphabetical; `modifiedAt` = the newest of those files' modification times in milliseconds, or `null` with no files. The scan SHALL NOT follow symbolic links to directories, SHALL NOT list symbolically linked files in `docs`, and SHALL read no file other than `<root>/.spectra.yaml`, `tasks.md` and `.openspec.yaml` contents. The reply SHALL be `ok: true` with `data: { "root", "specDir" (relative to root), "warning" (only when set), "truncated", "active", "parked", "archived" }`, filling active, then parked, then archived, keeping at most 1000 changes in total and at most 100 docs per change, with `truncated: true` when anything was dropped. It SHALL reply `error: "spectra_failed"` with a detail of at most 500 characters when the directory is missing (`no working directory for target`) or step 1 fails (`not a git repository`).

#### Scenario: Changes listed in three groups

- **WHEN** root is `/r`, `/r/.spectra.yaml` contains `spec_dir: docs/spectra`, `/r/docs/spectra/changes/` holds folders `add-x` and `archive`, `/r/docs/spectra/changes/archive/` holds `2026-11-01-old`, and the common dir `/r/.git` holds `spectra-app/changes/draft-y`
- **THEN** the reply has `specDir: "docs/spectra"`, `active` names `["add-x"]`, `archived` names `["2026-11-01-old"]` and `parked` names `["draft-y"]`

#### Scenario: Not a repository

- **WHEN** `git rev-parse --show-toplevel` exits 128
- **THEN** the agent replies `error: "spectra_failed"` with detail `not a git repository` and reads no file

#### Scenario: Worktree finds the main repository's parked changes

- **WHEN** the session directory is the worktree `/r/.claude/worktrees/a` and `git rev-parse --path-format=absolute --git-common-dir` prints `/r/.git`
- **THEN** the parked group is read from `/r/.git/spectra-app/changes`

##### Example: spec directory resolution

| `.spectra.yaml` | specDir | warning |
| --------------- | ------- | ------- |
| (no file) | `openspec` | (none) |
| `spec_dir: docs/spectra  # where specs live` | `docs/spectra` | (none) |
| `spec_dir: "docs/spectra"` | `docs/spectra` | (none) |
| `spec_dir: [a, b]` | `openspec` | `notString` |
| `spec_dir: ""` | `openspec` | `empty` |
| `spec_dir: ../other` | `openspec` | `outside` |
| `spec_dir: /etc` | `openspec` | `outside` |

##### Example: change fields

| Files in the change folder | Field |
| -------------------------- | ----- |
| `tasks.md` with `- [x] a`, `  - [ ] b`, and inside a ```` ``` ```` block `- [x] c` | `progress: { complete: 1, total: 2 }` |
| `tasks.md` with no checkbox | `progress: null` |
| `.openspec.yaml` with `created_by: Fripig <a@b.c>` | `proposer: "Fripig"` |
| `.openspec.yaml` with `created: 2026-11-23T10:00:00Z` | `createdAt: "2026-11-23"` |
| `.openspec.yaml` with `created: yesterday` | `createdAt: null` |
| `notes.md`, `tasks.md`, `proposal.md`, `specs/b/spec.md`, `design.md`, `specs/a/spec.md` | `docs: ["proposal.md", "design.md", "tasks.md", "specs/a/spec.md", "specs/b/spec.md", "notes.md"]` |
| `.openspec.yaml` and `image.png` only | `docs: []`, `modifiedAt: null` |

#### Scenario: Large archive truncated

- **WHEN** active holds 3 changes and archived holds 1200
- **THEN** the reply keeps all 3 active changes and 997 archived changes and sets `truncated: true`

---
### Requirement: Read one Spectra change document

For `spectra-doc`, after the target check, the host agent SHALL treat `text` as a document reference `<group>/<change>/<file>` and SHALL refuse it with `error: "spectra_failed"` and detail `bad document reference`, before reading any file, when `text` is not a string, is longer than 512 characters, contains a control character or a backslash, `group` is not `active`, `parked` or `archived`, any `/`-separated segment is empty, `.` or `..`, `file` does not end in `.md`, or `group` is `active` and `change` is `archive`. It SHALL then determine root, common dir and spec dir as in "List Spectra changes for a session's repository", take the group's base folder (`<spec dir>/changes`, `<common dir>/spectra-app/changes`, or `<spec dir>/changes/archive`), and SHALL read the file only when its real path (all symbolic links resolved) lies inside the base folder's real path and it is a regular file of at most 262144 bytes. It SHALL reply `ok: true` with `data: { "ref", "text", "modifiedAt" }`, or `error: "spectra_failed"` with detail `document not found`, `document outside changes folder`, or `document too large`.

#### Scenario: Proposal read

- **WHEN** the agent receives `{ "action": "spectra-doc", "target": "t4w", "text": "active/add-x/proposal.md" }` and `/r/docs/spectra/changes/add-x/proposal.md` holds `## Why`
- **THEN** it replies `ok: true` with `data.ref` `active/add-x/proposal.md` and `data.text` `## Why`

#### Scenario: Symlink out of the changes folder refused

- **WHEN** `/r/docs/spectra/changes/add-x/leak.md` is a symbolic link to `/Users/x/.ssh/notes.md` and the reference is `active/add-x/leak.md`
- **THEN** the agent replies `error: "spectra_failed"` with detail `document outside changes folder` and returns no file text

##### Example: reference checks

| text | Result |
| ---- | ------ |
| `active/add-x/specs/a/spec.md` | read |
| `archived/2026-11-01-old/tasks.md` | read |
| `active/../../../.ssh/id_rsa.md` | `bad document reference` |
| `active/add-x/.openspec.yaml` | `bad document reference` |
| `active/archive/old/proposal.md` | `bad document reference` |
| `specs/a/spec.md` | `bad document reference` |
| `active/add-x/missing.md` | `document not found` |
| `active/add-x/huge.md` (300000 bytes) | `document too large` |
