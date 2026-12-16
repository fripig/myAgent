# host-agent Specification

## Purpose

The host agent runs on each of the owner's computers and is the only process there that touches herdr-core. It connects outbound to the relay hub and turns a small allowlist of actions on that computer's own terminals into `hc` commands, so a compromised web page or Worker cannot obtain a shell.

## Requirements

### Requirement: Outbound connection with reconnect

The host agent SHALL connect to the hub's `/agent` WebSocket with the Access service token headers and its own host's bearer token, and on close or connection failure SHALL retry with exponential backoff starting at 1 second, doubling up to 30 seconds, with ±20% jitter, resetting the backoff after a connection has stayed open for 60 seconds.

#### Scenario: Hub unreachable

- **WHEN** three consecutive connection attempts fail
- **THEN** the waits between attempts are approximately 1 s, 2 s and 4 s (each within ±20%)

---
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


<!-- @trace
source: skill-hints-in-prompt
updated: 2026-12-15
code:
  - demo/shoot.mjs
  - worker/public/style.css
  - worker/tsconfig.json
  - shared/protocol.ts
  - worker/src/dashboard/main.ts
  - docs/images/answer-flow.webp
  - docs/images/skills.png
  - worker/package.json
  - docs/images/answer.png
  - demo/check.mjs
  - docs/images/skills-panel.png
  - worker/src/dashboard/skills.ts
  - demo/run.sh
  - worker/vitest.config.ts
  - agent/src/allowlist.ts
  - worker/public/index.html
  - demo/mock-agent.mjs
  - README.md
  - worker/tsconfig.dashboard.json
  - agent/src/skills.ts
tests:
  - agent/test/allowlist.test.ts
  - agent/test/skills.test.ts
  - worker/test/skills.test.ts
-->

---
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


<!-- @trace
source: skill-hints-in-prompt
updated: 2026-12-15
code:
  - demo/shoot.mjs
  - worker/public/style.css
  - worker/tsconfig.json
  - shared/protocol.ts
  - worker/src/dashboard/main.ts
  - docs/images/answer-flow.webp
  - docs/images/skills.png
  - worker/package.json
  - docs/images/answer.png
  - demo/check.mjs
  - docs/images/skills-panel.png
  - worker/src/dashboard/skills.ts
  - demo/run.sh
  - worker/vitest.config.ts
  - agent/src/allowlist.ts
  - worker/public/index.html
  - demo/mock-agent.mjs
  - README.md
  - worker/tsconfig.dashboard.json
  - agent/src/skills.ts
tests:
  - agent/test/allowlist.test.ts
  - agent/test/skills.test.ts
  - worker/test/skills.test.ts
-->

---
### Requirement: Key and text limits

For `key`, the host agent SHALL accept only `1` through `9`, `enter`, `esc`, `up`, `down`, `tab`, and `end`, otherwise replying `error: "key_not_allowed"`. For `send`, it SHALL accept text of 1 to 4000 characters containing no control characters other than newline and tab, otherwise replying `error: "text_not_allowed"`.

#### Scenario: Ctrl key refused

- **WHEN** the agent receives a `key` action with key `ctrl+c`
- **THEN** it replies with `error: "key_not_allowed"`

#### Scenario: End key accepted

- **WHEN** the agent receives a `key` action with key `end` for a live `claude-code` terminal `t6`
- **THEN** it runs `hc keys t6 end` and replies `ok: true`

#### Scenario: Escape sequence in prompt refused

- **WHEN** the agent receives a `send` whose text contains the character U+001B
- **THEN** it replies with `error: "text_not_allowed"`


<!-- @trace
source: dashboard-key-set
updated: 2026-12-03
code:
  - README.md
  - shared/protocol.ts
  - worker/public/style.css
  - worker/src/dashboard/model.ts
  - worker/public/index.html
tests:
  - worker/test/feedback.test.ts
  - agent/test/allowlist.test.ts
-->

---
### Requirement: Read output bounds

For `read`, the host agent SHALL run `hc read <target> --lines 160` and SHALL return at most the last 200 lines and at most 64 KiB of its output.

#### Scenario: Long history

- **WHEN** `hc read` returns 5,000 lines
- **THEN** the result `data` contains only the last 200 lines

---
### Requirement: hc failures are reported, not fatal

Each `hc` invocation SHALL time out after 10 seconds. A timeout or non-zero exit SHALL produce `error: "hc_failed"` with stderr truncated to 500 characters, and the agent SHALL keep running.

#### Scenario: hc hangs

- **WHEN** `hc read` does not exit within 10 seconds
- **THEN** the agent kills it, replies with `error: "hc_failed"`, and continues processing later commands

---
### Requirement: Throttled status streaming of local terminals

The host agent SHALL report only local terminals, meaning `hc ls` entries whose `address` contains no `/`. It SHALL send a `snapshot` built from `hc ls --json` on every connect and every 60 seconds, carrying `launchers` (each launcher's `id` and `label`, in config order, never its `argv`) and `defaultLauncher`, and marking each terminal listed by `hc ls --json --label csr.launcher=<id>` for a tagged launcher with `launcher: <id>` and, when its `hc get --json` labels include a non-empty `csr.name`, with that value as `name`, filling `statusKind` and `statusMsg` from `hc get --json` for terminals whose status is `blocked`. It SHALL follow `hc events --json`, merge each `status` event into the last known terminal record (keeping `where`, `name` and `launcher`, taking `status`, `statusKind`, `statusMsg` from the event's status object), and SHALL send a `status` frame for a terminal only when its `status`, `statusMsg`, `where`, or `state` changed, at most once per terminal per second. If the `hc events` process exits, the agent SHALL restart it after 2 seconds and send a fresh snapshot.

#### Scenario: Remote terminals are not reported

- **WHEN** `hc ls --json` lists `t4x` and `macmini/t1`
- **THEN** the snapshot contains `t4x` and not `macmini/t1`

#### Scenario: Burst of output events

- **WHEN** `hc events` emits 50 lines for terminal `t4x` within one second and its status changes once
- **THEN** the agent sends at most one `status` frame for `t4x` in that second

#### Scenario: Snapshot advertises launchers and tags terminals

- **WHEN** the config lists `claude` (`Claude Code`) and tagged `codex` (`Codex`, argv `["codex"]`) with default `codex`, `hc ls --json` lists `t4x` (claude-code) and `t70` (agent null), `hc ls --json --label csr.launcher=codex` lists `t70`, and `hc get --json t70` shows labels `{ "csr.launcher": "codex", "csr.name": "refactor" }`
- **THEN** the snapshot has `launchers: [{ "id": "claude", "label": "Claude Code" }, { "id": "codex", "label": "Codex" }]`, `defaultLauncher: "codex"`, and terminal `t70` with `launcher: "codex"` and `name: "refactor"`, and no frame contains `["codex"]` as argv

#### Scenario: Built-in config makes no label queries

- **WHEN** the config has no `launchers`
- **THEN** building a snapshot runs no `hc ls` with `--label`

##### Example: merging a status event

- **GIVEN** the last record for `t4x` is `{ "address": "t4x", "agent": "claude-code", "name": "csr-test", "status": "working" }`
- **WHEN** `hc events` emits `{ "params": { "type": "status", "terminal": "t4x", "data": { "status": { "app": "claude-code", "kind": "permission", "msg": "approve Bash: mkdir -p sub2", "state": "blocked" } } } }`
- **THEN** the agent sends a `status` frame whose terminal is `{ "address": "t4x", "agent": "claude-code", "name": "csr-test", "status": "blocked", "statusKind": "permission", "statusMsg": "approve Bash: mkdir -p sub2" }`

---
### Requirement: Create a Claude Code session beside an existing one

For `create`, after the target check (or, for a `create` with `cwd`, without one), the host agent SHALL accept an optional `text` as the session name only if it is 1 to 64 characters with no control characters (tab and newline included), otherwise replying `error: "text_not_allowed"`. It SHALL accept an optional `issue` only if it is an integer from 1 to 999999, otherwise replying `error: "text_not_allowed"`. It SHALL resolve the launcher: an absent `launcher` means `defaultLauncher`, or the built-in `claude` launcher when `issue` is given; a `launcher` that is not a string naming an id in the host's list, or a tagged launcher together with `issue`, SHALL be refused with `error: "launcher_not_allowed"` without running `hc get` or `hc run`. A `create` carrying a `cwd` field SHALL be accepted only when it carries no `target`, `cwd` is a string of 1 to 1024 characters with no control characters that starts with `/`, its resolved real path (symlinks followed) names an existing directory, and that path equals the agent user's resolved home directory or starts with it followed by `/`; otherwise the agent SHALL reply `error: "cwd_not_allowed"` without running `hc run`. The `cwd` check SHALL run after the launcher is resolved and before the session limit is counted. It SHALL count the live local terminals that are allowed targets (`claude-code`, or tagged with a configured launcher id) and SHALL reply `error: "session_limit"` without running `hc run` when the count is at least `LIMITS.maxClaudeSessions` (40). Otherwise the working directory SHALL be the resolved `cwd` path when `cwd` was given; else it SHALL run `hc get --json <target>` and take the working directory as `foreground.cwd` when the foreground `argv[0]` ends in `claude`, else the record's `cwd`. It SHALL run exactly, for a Claude launcher with argv `[claude, a1…an]`, `hc run --bg --json --no-parent --cwd <dir> [--label herdr.space=<id>] -- /bin/zsh -lc 'exec claude "$@"' csr a1…an [-n <name>] [<prompt>]` (the built-in launcher has no `a1…an`, giving today's argv), and for a tagged launcher with id `<lid>` and argv `[p, a1…an]`, `hc run --bg --json --no-parent --cwd <dir> [--label herdr.space=<id>] --label csr.launcher=<lid> [--label csr.name=<name>] -- /bin/zsh -lc 'exec "$@"' csr p a1…an`, where `--label herdr.space=<id>` is present only when a target was given and its labels include `herdr.space` (copying its value), `[-n <name>]` and `[--label csr.name=<name>]` only when a name was given, and `<prompt>` only when `issue` was given. The prompt SHALL be one argv element built by the agent from `issue` and the provider of `<dir>` (`git remote get-url origin` run in `<dir>` matching `github.com` → GitHub, anything else or a failure → GitLab):

- GitHub: ``請先用 `gh issue view <issue> --json title,body,labels,comments` 讀取 issue #<issue> 的內容與留言，摘要需求、驗收條件與待釐清的地方。摘要完先停下來等我指示，不要開始改程式碼。``
- GitLab: ``請先用 `glab issue view <issue> --comments` 讀取 issue #<issue> 的內容與留言，摘要需求、驗收條件與待釐清的地方。摘要完先停下來等我指示，不要開始改程式碼。``

It SHALL reply `ok: true` with `data: { "address": <new address> }` taken from the `hc run` output, followed by a fresh `snapshot` frame, and `error: "hc_failed"` when `hc run` fails, times out or prints no address. The browser's frame SHALL NOT supply the program, arguments, labels or prompt text; it supplies at most a launcher id and a `cwd` that passes the checks above.

#### Scenario: Session created with a name

- **WHEN** the agent receives `{ "action": "create", "target": "t4w", "text": "fix login" }`, `t4w` is a live `claude-code` terminal whose `hc get` shows `foreground: { argv: ["claude"], cwd: "/Users/x/git/myAgent" }` and labels `{ "herdr.space": "spd42" }`, and `hc run` prints `{ "address": "t5a", "agent": "zsh", "state": "live" }`
- **THEN** it runs `hc run --bg --json --no-parent --cwd /Users/x/git/myAgent --label herdr.space=spd42 -- /bin/zsh -lc 'exec claude "$@"' csr -n "fix login"` and replies `ok: true` with `data: { "address": "t5a" }`

#### Scenario: Sibling outside Herdr desktop

- **WHEN** the target's `hc get` record has no `herdr.space` label and the agent receives a `create` without text
- **THEN** the `hc run` argv contains no `--label` and ends with `csr`

#### Scenario: Shell injection in the name stays one argument

- **WHEN** the agent receives `create` for `t4w` with text `x"; rm -rf ~; echo "`
- **THEN** the `hc run` argv ends with `csr`, `-n`, and that exact text as one element, and no other element contains it

#### Scenario: Codex session created

- **WHEN** the config has tagged launcher `codex` with argv `["codex"]`, the agent receives `{ "action": "create", "target": "t4w", "text": "refactor", "launcher": "codex" }`, and `t4w` is the sibling from "Session created with a name"
- **THEN** it runs `hc run --bg --json --no-parent --cwd /Users/x/git/myAgent --label herdr.space=spd42 --label csr.launcher=codex --label csr.name=refactor -- /bin/zsh -lc 'exec "$@"' csr codex`

#### Scenario: Claude launcher with arguments

- **WHEN** the config has launcher `claude-opus` with argv `["claude", "--model", "opus"]` and the agent receives `create` for `t4w` with `launcher` `claude-opus` and text `x`
- **THEN** the `hc run` argv ends with `-- /bin/zsh -lc 'exec claude "$@"' csr --model opus -n x` and carries no `csr.launcher` label

#### Scenario: Default launcher used

- **WHEN** `defaultLauncher` is `codex` and the agent receives `create` for `t4w` without `launcher` and without `issue`
- **THEN** it starts the `codex` launcher

#### Scenario: Unknown launcher refused

- **WHEN** the agent receives `create` for `t4w` with `launcher` `bash`
- **THEN** it replies `error: "launcher_not_allowed"` and does not run `hc get` or `hc run`

#### Scenario: Issue with a tagged launcher refused

- **WHEN** the agent receives `create` for `t4w` with `issue` 12 and `launcher` `codex`
- **THEN** it replies `error: "launcher_not_allowed"`

#### Scenario: Issue without launcher uses Claude

- **WHEN** `defaultLauncher` is `codex` and the agent receives `create` for `t4w` with `issue` 12 and no `launcher`
- **THEN** the `hc run` argv uses `exec claude "$@"` and ends with the issue prompt

#### Scenario: Cap reached

- **WHEN** 40 live local terminals are allowed targets (for example 38 `claude-code` and 2 tagged `codex`) and the agent receives a valid `create`
- **THEN** it replies `error: "session_limit"` and does not run `hc get` or `hc run`

#### Scenario: Session created for a GitHub issue

- **WHEN** the agent receives `{ "action": "create", "target": "t4w", "text": "#12 新增登入頁", "issue": 12 }`, the directory is `/Users/x/git/myAgent`, and `git remote get-url origin` there prints `https://github.com/fripig/myAgent.git`
- **THEN** the `hc run` argv ends with `csr`, `-n`, `#12 新增登入頁`, and the GitHub prompt for issue 12 as one element

#### Scenario: Issue number refused

- **WHEN** the agent receives `create` for `t4w` with `issue` `"12; rm -rf ~"`
- **THEN** it replies `error: "text_not_allowed"` and does not run `hc get` or `hc run`

#### Scenario: Session created in a named directory

- **WHEN** the agent's home directory is `/Users/x`, `/Users/x/git/myAgent` is a directory, and the agent receives `{ "action": "create", "cwd": "/Users/x/git/myAgent", "text": "fix login" }` and `hc run` prints `{ "address": "t5c", "agent": "zsh", "state": "live" }`
- **THEN** it runs no `hc get` and runs `hc run --bg --json --no-parent --cwd /Users/x/git/myAgent -- /bin/zsh -lc 'exec claude "$@"' csr -n "fix login"` and replies `ok: true` with `data: { "address": "t5c" }`

#### Scenario: Session for an issue in a named directory

- **WHEN** the agent receives `{ "action": "create", "cwd": "/Users/x/git/myAgent", "text": "#12 新增登入頁", "issue": 12 }` and `git remote get-url origin` in that directory prints `https://github.com/fripig/myAgent.git`
- **THEN** the `hc run` argv contains `--cwd /Users/x/git/myAgent`, no `--label`, and ends with `csr`, `-n`, `#12 新增登入頁`, and the GitHub prompt for issue 12

#### Scenario: Directory with a target refused

- **WHEN** the agent receives `create` with `target` `t4w` and `cwd` `/Users/x/git/myAgent`
- **THEN** it replies `error: "cwd_not_allowed"` and does not run `hc get` or `hc run`

##### Example: directory checks (home `/Users/x`)

| cwd | filesystem | Result |
| --- | ---------- | ------ |
| `/Users/x/git/myAgent` | directory | allowed, `--cwd /Users/x/git/myAgent` |
| `/Users/x` | directory | allowed |
| `/Users/x/git/../git/myAgent` | directory | allowed, `--cwd /Users/x/git/myAgent` |
| `/Users/x/git/nope` | missing | `cwd_not_allowed` |
| `/Users/x/notes.txt` | regular file | `cwd_not_allowed` |
| `/Users/x/etc-link` | symlink to `/etc` | `cwd_not_allowed` |
| `/Users/xy/git` | directory | `cwd_not_allowed` |
| `/tmp` | directory | `cwd_not_allowed` |
| `git/myAgent` | (relative) | `cwd_not_allowed` |
| `""` | (empty) | `cwd_not_allowed` |
| `/Users/x/a\nb` | (control character) | `cwd_not_allowed` |
| `["/Users/x"]` | (not a string) | `cwd_not_allowed` |

##### Example: session name checks

| text | Result |
| ---- | ------ |
| (absent) | allowed, no `-n` |
| `fix login` | allowed |
| 64 × `a` | allowed |
| 65 × `a` | `text_not_allowed` |
| `a\tb` | `text_not_allowed` |
| `a\nb` | `text_not_allowed` |
| `""` (empty string) | `text_not_allowed` |

##### Example: issue checks

| issue | origin remote | Result |
| ----- | ------------- | ------ |
| (absent) | any | allowed, no prompt |
| `12` | `git@github.com:a/b.git` | allowed, GitHub prompt |
| `12` | `https://gitlab.example.com/a/b.git` | allowed, GitLab prompt |
| `12` | (git fails) | allowed, GitLab prompt |
| `999999` | any | allowed |
| `0` | any | `text_not_allowed` |
| `1000000` | any | `text_not_allowed` |
| `1.5` | any | `text_not_allowed` |
| `"12"` (string) | any | `text_not_allowed` |

##### Example: working directory choice

| hc get foreground | hc get cwd | Directory used |
| ----------------- | ---------- | -------------- |
| `{ argv: ["claude"], cwd: "/a/myAgent" }` | `/a/newssite` | `/a/myAgent` |
| `{ argv: ["/Users/x/.local/bin/claude", "-n", "y"], cwd: "/a/b" }` | `/a/c` | `/a/b` |
| `{ argv: ["node"], cwd: "/a/b" }` | `/a/c` | `/a/c` |
| (absent) | `/a/c` | `/a/c` |


<!-- @trace
source: create-on-any-host
updated: 2026-12-10
code:
  - agent/src/allowlist.ts
  - worker/src/hub.ts
  - agent/src/terminals.ts
  - agent/src/agent.ts
  - demo/check.mjs
  - worker/src/dashboard/model.ts
  - agent/src/main.ts
  - demo/mock-agent.mjs
  - shared/protocol.ts
  - worker/public/style.css
  - worker/src/dashboard/issues.ts
  - worker/public/index.html
  - worker/src/dashboard/main.ts
tests:
  - worker/test/hub.test.ts
  - worker/test/create.test.ts
  - agent/test/allowlist.test.ts
  - agent/test/connection.test.ts
  - worker/test/issues.test.ts
-->

---
### Requirement: Close a Claude Code session

For `close`, after the target check, the host agent SHALL run `hc kill --json <target>` and then `hc rm --json <target>`, and SHALL reply `ok: true` with `data: { "closed": <target> }` when both succeed, followed by a fresh `snapshot` frame built from `hc ls --json` so the closed terminal leaves the dashboard at once. When `hc kill` fails it SHALL NOT run `hc rm`; when either fails or times out it SHALL reply `error: "hc_failed"` with the detail.

#### Scenario: Session closed

- **WHEN** the agent receives `{ "action": "close", "target": "t55" }` and `t55` is a live `claude-code` terminal
- **THEN** it runs `hc kill --json t55` then `hc rm --json t55`, replies `ok: true` with `data: { "closed": "t55" }`, and then sends a `snapshot` that does not list `t55`

#### Scenario: Kill fails

- **WHEN** `hc kill --json t55` exits non-zero with stderr `no such terminal`
- **THEN** the agent replies `error: "hc_failed"` with detail `no such terminal` and does not run `hc rm`

<!-- @trace
source: workspace-new-session
updated: 2026-12-03
code:
  - agent/src/allowlist.ts
  - README.md
  - worker/public/index.html
  - worker/package.json
  - agent/src/agent.ts
  - agent/src/hc.ts
  - worker/public/style.css
  - worker/src/dashboard/model.ts
  - worker/tsconfig.dashboard.json
  - worker/vitest.config.ts
  - shared/protocol.ts
  - worker/src/dashboard/main.ts
  - worker/tsconfig.json
tests:
  - agent/test/hc.test.ts
  - agent/test/allowlist.test.ts
  - agent/test/connection.test.ts
  - worker/test/create.test.ts
-->

---
### Requirement: Screen watch streams the terminal

The host agent SHALL accept `watch` and `unwatch` commands carrying a `target` and the hub-supplied `origin`. `watch` SHALL be checked like `read` (live local `claude-code` terminal) and SHALL hold a lease for that `origin` and `target` for 30 seconds from the latest `watch`; `unwatch` SHALL end it. At most 4 leases SHALL exist at once; a `watch` that would create a fifth SHALL be answered with `error: "watch_limit"`.

When a lease starts, the agent SHALL read the terminal's `cols` and `rows` with `hc get` and SHALL open one `terminal.attach` stream for that lease through `hc connect` in framed mode, with `observe: false`, `history: 160`, and exactly those `cols` and `rows`, so that attaching does not change the terminal's size. It SHALL send the stream's output to the hub as `{ "type": "term", "origin", "target", "seq", "cols", "rows", "data" }`, where `data` is the output bytes encoded as base64, `cols` and `rows` are the terminal's current size, and `seq` starts at 1 per lease and increases by 1 per frame. The first frame of a lease SHALL carry `"reset": true` and SHALL begin with the stream's first paint. When `hc events` reports a `size` event for the lease's target, the agent SHALL take that event's `cols` and `rows` as the lease's size, and the next frame SHALL carry them; when no output follows within 50 milliseconds, the agent SHALL send a frame with empty `data` carrying the new size. The agent SHALL batch output so that it sends at most one `term` frame per lease every 50 milliseconds, and SHALL split output so that no frame's decoded `data` exceeds 32 KiB.

A lease SHALL end when it expires, on `unwatch`, when the hub connection closes, or when its stream closes or fails; the agent SHALL then close that stream and send no further frames for the lease. Renewing a lease SHALL keep its stream and its `seq`.

#### Scenario: First frame resets the screen

- **WHEN** origin `u1` watches `t4x`, whose size is 154 columns by 41 rows
- **THEN** the agent attaches with `cols: 154` and `rows: 41`, and its first frame is `{ "type": "term", "origin": "u1", "target": "t4x", "seq": 1, "reset": true, "cols": 154, "rows": 41, "data": <base64 of the first paint> }`

#### Scenario: Output is batched

- **WHEN** the stream delivers 30 chunks of output within 50 milliseconds after a frame was sent
- **THEN** the agent sends them as one frame whose `seq` is one more than the previous frame's

#### Scenario: Large output is split

- **WHEN** the stream delivers 80 KiB of output at once
- **THEN** the agent sends it as 3 frames with consecutive `seq`, none of whose decoded `data` exceeds 32 KiB

#### Scenario: Size change

- **WHEN** `hc events` reports `{ "type": "size", "terminal": "t4x", "data": { "cols": 120, "rows": 40 } }` while `t4x` is watched
- **THEN** the next frame for that lease carries `"cols": 120, "rows": 40`, and a frame with empty `data` is sent within 50 milliseconds if no output arrives

#### Scenario: Lease expires

- **WHEN** 30 seconds pass after the last `watch` for `u1` and `t4x` with no renewal
- **THEN** the agent closes that lease's stream and sends no further frames for it

#### Scenario: Watch limit

- **WHEN** 4 leases are active and a `watch` arrives for a fifth origin and target pair
- **THEN** the agent answers `{ "ok": false, "error": "watch_limit" }`


<!-- @trace
source: term-xterm-stream
updated: 2026-12-03
code:
  - agent/src/attach.ts
  - worker/public/style.css
  - agent/src/watch.ts
  - agent/src/hc.ts
  - worker/public/index.html
  - agent/src/allowlist.ts
  - agent/src/main.ts
  - agent/src/mouse.ts
  - worker/src/dashboard/css.d.ts
  - worker/src/dashboard/screen.ts
  - worker/src/dashboard/main.ts
  - agent/src/agent.ts
  - worker/src/dashboard/model.ts
  - README.md
  - shared/protocol.ts
  - worker/src/hub.ts
  - worker/package.json
tests:
  - agent/test/attach.test.ts
  - agent/test/connection.test.ts
  - agent/test/hc.test.ts
  - agent/test/mouse.test.ts
  - worker/test/hub.test.ts
  - agent/test/fixtures/hc-attach-framed.bin
  - agent/test/watch.test.ts
  - agent/test/allowlist.test.ts
  - worker/test/screen.test.ts
-->

---
### Requirement: Mouse input through the watch stream

The host agent SHALL accept a `mouse` command carrying a `target` and a `mouse` object `{ "kind", "button", "col", "row" }`, where `kind` is one of `press`, `release`, `wheel-up` and `wheel-down`, `button` is one of `left`, `middle` and `right` (ignored for wheel kinds), and `col` and `row` are integers counted from 1. It SHALL accept the command only when all of the following hold, otherwise replying `error: "mouse_not_allowed"` and writing nothing:

- the hub-supplied `origin` holds an active lease on `target`;
- the program in that terminal has enabled mouse reporting (DEC private mode 1000, 1002 or 1003 set and not reset in that lease's stream);
- `1 <= col <= cols` and `1 <= row <= rows` for the lease's current size;
- when SGR encoding (mode 1006) is not enabled, `col` and `row` are both at most 223.

The agent SHALL build the escape sequence itself and write it to the lease's attach stream as input: with mode 1006 enabled, `ESC [ < b ; col ; row M` for press and wheel and `ESC [ < b ; col ; row m` for release; otherwise `ESC [ M` followed by the bytes `32 + b`, `32 + col` and `32 + row`, with `b = 3` for release. `b` SHALL be 0 for left, 1 for middle, 2 for right, 64 for `wheel-up` and 65 for `wheel-down`. The agent SHALL NOT write any other input to an attach stream.

#### Scenario: SGR click

- **WHEN** origin `u1` watches `t4x`, the program has set modes 1000 and 1006, and `u1` sends `mouse` with `{ "kind": "press", "button": "left", "col": 10, "row": 5 }`
- **THEN** the agent writes `ESC [ < 0 ; 10 ; 5 M` to the stream and replies `ok: true`

##### Example: encodings

| Modes set | Event | Bytes written |
| --- | --- | --- |
| 1000, 1006 | release left at 10,5 | `ESC [ < 0 ; 10 ; 5 m` |
| 1000, 1006 | wheel-down at 3,7 | `ESC [ < 65 ; 3 ; 7 M` |
| 1000 | press right at 1,1 | `ESC [ M` then bytes 34, 33, 33 |
| 1000 | release left at 2,3 | `ESC [ M` then bytes 35, 34, 35 |

#### Scenario: Mouse reporting off

- **WHEN** the program in `t4x` has not set mode 1000, 1002 or 1003, or has reset it
- **THEN** a `mouse` command for `t4x` is answered with `error: "mouse_not_allowed"` and nothing is written

#### Scenario: No lease

- **WHEN** origin `u2` holds no lease on `t4x` and sends `mouse` for `t4x`
- **THEN** the agent replies `error: "mouse_not_allowed"` and writes nothing

#### Scenario: Position outside the screen

- **WHEN** the lease's size is 154 by 41 and a `mouse` command carries `col: 155`
- **THEN** the agent replies `error: "mouse_not_allowed"` and writes nothing

#### Scenario: Legacy encoding beyond its range

- **WHEN** the program set mode 1000 but not 1006, the size is 240 by 50, and a `mouse` command carries `col: 230`
- **THEN** the agent replies `error: "mouse_not_allowed"` and writes nothing

<!-- @trace
source: term-xterm-stream
updated: 2026-12-03
code:
  - agent/src/attach.ts
  - worker/public/style.css
  - agent/src/watch.ts
  - agent/src/hc.ts
  - worker/public/index.html
  - agent/src/allowlist.ts
  - agent/src/main.ts
  - agent/src/mouse.ts
  - worker/src/dashboard/css.d.ts
  - worker/src/dashboard/screen.ts
  - worker/src/dashboard/main.ts
  - agent/src/agent.ts
  - worker/src/dashboard/model.ts
  - README.md
  - shared/protocol.ts
  - worker/src/hub.ts
  - worker/package.json
tests:
  - agent/test/attach.test.ts
  - agent/test/connection.test.ts
  - agent/test/hc.test.ts
  - agent/test/mouse.test.ts
  - worker/test/hub.test.ts
  - agent/test/fixtures/hc-attach-framed.bin
  - agent/test/watch.test.ts
  - agent/test/allowlist.test.ts
  - worker/test/screen.test.ts
-->

---
### Requirement: List assigned issues for a session's repository

For `issues`, after the target check, the host agent SHALL take the directory as in `create` (from `hc get --json <target>`) and SHALL run, each as `/bin/zsh -lc 'exec "$@"' csr <program> <args…>` with the given cwd, at most `LIMITS.toolTimeoutMs` (12000 ms) each, stdout capped at `LIMITS.toolMaxBytes` (1048576 bytes), and without `HC_*` environment variables:

1. `git rev-parse --show-toplevel` in the directory → root;
2. `git remote get-url origin` in root → provider: GitHub when the URL matches `github.com` followed by `:` or `/` (case-insensitive), otherwise or on failure GitLab;
3. GitHub: `gh issue list --assignee @me --state open --limit 100 --json number,title,labels,url,updatedAt` in root; GitLab: `glab issue list --assignee=@me --per-page 100 --output json` in root. When the frame's `scope` is `"all"`, the same commands SHALL run without the assignee arguments (`--assignee @me` for GitHub, `--assignee=@me` for GitLab); any other or missing `scope` SHALL list assigned issues. No part of the frame SHALL become an argument.

It SHALL reply `ok: true` with `data: { "root", "provider": "github" | "gitlab", "scope": "mine" | "all", "board", "issues" }`, where `scope` is `"all"` exactly when the unfiltered commands ran, `board` comes from "Issue board from the repository's CLAUDE.md" and each of at most 100 issues is `{ "id", "title", "url", "updatedAt", "status", "labels" }`: `id` from `number` (GitHub) or `iid` (GitLab), `url` from `url` or `web_url` kept only when it starts with `https://` (else `""`), `title` with control characters removed, `status` the first of the issue's labels that is a board status, else `（無狀態）`, and `labels` the issue's label names in the CLI's order with control characters removed, empty names dropped, each cut to 50 characters, at most 20. It SHALL reply `error: "issues_failed"` with a detail of at most 500 characters when the directory is missing (`no working directory for target`), step 1 fails (`not a git repository`), or step 3 exits non-zero, times out, exceeds the cap, or prints output that is not a JSON array.

#### Scenario: GitHub issues listed

- **WHEN** the agent receives `{ "action": "issues", "target": "t4w" }`, the directory is `/Users/x/git/myAgent/.claude/worktrees/a`, `git rev-parse --show-toplevel` prints `/Users/x/git/myAgent/.claude/worktrees/a`, origin is `https://github.com/fripig/myAgent.git`, and `gh issue list` prints `[{"number":12,"title":"新增登入頁","labels":[{"name":"bug"},{"name":"進行中"}],"url":"https://github.com/fripig/myAgent/issues/12","updatedAt":"2026-12-01T00:00:00Z"}]`
- **THEN** it replies `ok: true` with `provider: "github"`, `scope: "mine"`, `root: "/Users/x/git/myAgent/.claude/worktrees/a"` and `issues: [{ "id": 12, "title": "新增登入頁", "url": "https://github.com/fripig/myAgent/issues/12", "updatedAt": "2026-12-01T00:00:00Z", "status": "進行中", "labels": ["bug", "進行中"] }]`

#### Scenario: All open issues listed

- **WHEN** the agent receives `{ "action": "issues", "target": "t4w", "scope": "all" }` for a GitHub repository
- **THEN** it ran `gh issue list --state open --limit 100 --json number,title,labels,url,updatedAt` and replies with `scope: "all"`

#### Scenario: Unknown scope lists assigned issues

- **WHEN** the agent receives `issues` with `"scope": "everyone"`
- **THEN** it ran the command with the assignee arguments and replies with `scope: "mine"`

#### Scenario: GitLab issues listed

- **WHEN** origin is `git@gitlab.example.com:team/site.git` and `glab issue list` prints `[{"iid":303,"title":"匯出 CSV","labels":[],"web_url":"https://gitlab.example.com/team/site/-/issues/303","updated_at":"2026-11-30T00:00:00Z"}]`
- **THEN** it ran `glab issue list --assignee=@me --per-page 100 --output json` and replies `provider: "gitlab"` with one issue `{ "id": 303, "status": "（無狀態）", "labels": [], "url": "https://gitlab.example.com/team/site/-/issues/303" }`

#### Scenario: Not a repository

- **WHEN** `git rev-parse --show-toplevel` exits 128
- **THEN** the agent replies `error: "issues_failed"` with detail `not a git repository` and runs no `gh` or `glab`

#### Scenario: CLI not logged in

- **WHEN** `gh issue list` exits 4 with stderr `To get started with GitHub CLI, please run:  gh auth login`
- **THEN** the agent replies `error: "issues_failed"` with that first stderr line as detail

#### Scenario: CLI hangs

- **WHEN** `glab issue list` does not exit within 12000 ms
- **THEN** the agent kills it and replies `error: "issues_failed"`

##### Example: issue field mapping

| Raw | Mapped |
| --- | ------ |
| `url: "javascript:alert(1)"` | `url: ""` |
| `title: "a\u001b[31mb"` | `title: "a[31mb"` |
| labels `["討論中", "進行中"]` with board `進行中, 討論中, 已完成` | `status: "討論中"`, `labels: ["討論中", "進行中"]` |
| labels `["", "a\u0007b", 60 × "x"]` | `labels: ["ab", 50 × "x"]` |
| 25 labels | first 20 kept |
| 150 issues | first 100 kept |

---
### Requirement: Issue board from the repository's CLAUDE.md

The host agent SHALL read `<root>/CLAUDE.md`, then `<root>/.claude/CLAUDE.md`, and SHALL use the first file containing a heading matching `#{1,6} issue 狀態` (case-insensitive) followed by at least one list item (`-`, `*` or `+`) before the next heading. Each item SHALL become one status, with an optional trailing colour `#rgb` or `#rrggbb`. When neither file yields a list, the board SHALL be `進行中, 檢驗中, 測試站待檢驗, 正式站待檢驗, 已上線待檢驗, 可處理, 討論中, 已完成`. The last status SHALL be `done`. Every status except `done` SHALL get a colour: its own, else entry `i mod 7` of `#4ade80, #facc15, #22d3ee, #c084fc, #60a5fa, #fb923c, #f472b6`, where `i` is the status's 0-based position among the non-done statuses. The reply SHALL contain only `{ "statuses", "colors", "done" }`, never file text.

#### Scenario: Custom board

- **WHEN** `<root>/CLAUDE.md` contains `## Issue 狀態` followed by `- 進行中 #ff0000`, `- 討論中`, `- 已完成`, then `## Git`
- **THEN** the board is `{ "statuses": ["進行中", "討論中", "已完成"], "colors": { "進行中": "#ff0000", "討論中": "#facc15" }, "done": "已完成" }`

#### Scenario: No board section

- **WHEN** neither `<root>/CLAUDE.md` nor `<root>/.claude/CLAUDE.md` has an `Issue 狀態` heading with items
- **THEN** the board statuses are the default eight and `done` is `已完成`

---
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

---
### Requirement: Launch options in the host config

The host agent SHALL read an optional `launchers` array and an optional `defaultLauncher` string from its config file. Each launcher SHALL have an `id` matching `^[a-z0-9-]{1,32}$` and unique in the list, a `label` of 1 to 32 characters with no control characters, and an `argv` of 1 to 16 non-empty strings without NUL characters; the list SHALL hold 1 to 8 launchers. When `launchers` is absent the list SHALL be exactly `[{ "id": "claude", "label": "Claude Code", "argv": ["claude"] }]`. `defaultLauncher` SHALL name an id in the list and SHALL default to the first launcher's id. Any violation SHALL stop the agent at start with a message naming the offending field, before it connects to the hub. A launcher whose `argv[0]` is `claude` or ends in `/claude` is a Claude launcher; every other launcher is a tagged launcher.

#### Scenario: No launchers configured

- **WHEN** the config has no `launchers` and no `defaultLauncher`
- **THEN** the agent offers only `claude` (`Claude Code`) and uses it as the default

#### Scenario: Invalid id stops the agent

- **WHEN** the config lists a launcher with `id` `Codex!`
- **THEN** the agent exits at start with a message naming `launchers[0].id` and does not connect

##### Example: config checks

| launchers | defaultLauncher | Result |
| --------- | --------------- | ------ |
| (absent) | (absent) | built-in `claude`, default `claude` |
| `[{claude, "Claude Code", ["claude"]}, {codex, "Codex", ["codex"]}]` | `codex` | two launchers, default `codex` |
| `[{codex, "Codex", ["codex"]}]` | (absent) | one launcher, default `codex` |
| `[{codex, "Codex", ["codex"]}]` | `claude` | exit: `defaultLauncher` not in `launchers` |
| `[]` | (absent) | exit: `launchers` must hold 1 to 8 entries |
| two entries with id `codex` | (absent) | exit: duplicate `launchers[1].id` |
| `[{codex, "Codex", []}]` | (absent) | exit: `launchers[0].argv` |

---
### Requirement: Claude Code recap in snapshots

When building a snapshot, the host agent SHALL look up, for each local terminal whose `agent` is `claude-code`, the latest recap that Claude Code wrote for the session running in it, and SHALL set the terminal's `recap` (string) and `recapAt` (epoch milliseconds) when one is found. The lookup SHALL be: the integer `foreground.pid` from `hc get --json <address>`; the file `<home>/.claude/sessions/<pid>.json`, whose `sessionId` SHALL match `^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`; the transcript `<home>/.claude/projects/<dir>/<sessionId>.jsonl`, where `<dir>` is any single directory under `<home>/.claude/projects`; and, within at most the last 4 MiB (4194304 bytes) of that transcript, the last line that parses as a JSON object with `type` `system`, `subtype` `away_summary`, a non-empty string `content`, and a `timestamp` that parses as a date. `recap` SHALL be that `content` with one trailing ` (turn off recaps in /config)` removed, control characters removed, surrounding whitespace trimmed, and cut to at most 400 characters (`LIMITS.maxRecapChars`), the last of which SHALL be `…` when it was cut; `recapAt` SHALL be the parsed `timestamp`. When any step finds nothing, fails, or yields an empty `recap`, the terminal SHALL carry neither field and the snapshot SHALL still be sent. Terminals whose `agent` is not `claude-code` SHALL never carry either field. Merging a `status` event into a terminal record SHALL keep its `recap` and `recapAt`. A change in `recap` or `recapAt` alone SHALL NOT send a `status` frame; it SHALL make the next periodic snapshot differ from the last one sent, so that snapshot is sent.

#### Scenario: Recap found

- **WHEN** `hc get --json t3m` shows `foreground.pid` `68637`, `~/.claude/sessions/68637.json` has `sessionId` `cb209ec7-2fc2-473d-ae29-86b1014ab0f0`, and the last `away_summary` line of `~/.claude/projects/-Users-x-git-pts-2026-election/cb209ec7-2fc2-473d-ae29-86b1014ab0f0.jsonl` has `content` `目標是清理 Spectra change。下一步請你決定要不要推 tag。 (turn off recaps in /config)` and `timestamp` `2026-12-05T12:44:50.980Z`
- **THEN** the snapshot terminal `t3m` has `recap` `目標是清理 Spectra change。下一步請你決定要不要推 tag。` and `recapAt` `1796474690980`

#### Scenario: No recap is not an error

- **WHEN** the session file for a Claude Code terminal is missing, or its transcript holds no `away_summary` line within the last 4 MiB
- **THEN** the snapshot is sent, that terminal carries neither `recap` nor `recapAt`, and no error frame is sent

#### Scenario: Unsafe session id is refused

- **WHEN** `~/.claude/sessions/<pid>.json` has `sessionId` `../../etc/passwd`
- **THEN** no file outside `<home>/.claude/projects` is opened and the terminal carries no `recap`

#### Scenario: Status event keeps the recap

- **WHEN** the last record for `t3m` has `recap` `R` and `recapAt` `1000`, and `hc events` emits a status event for `t3m` with state `working`
- **THEN** the `status` frame for `t3m` has status `working`, `recap` `R` and `recapAt` `1000`

#### Scenario: New recap reaches the hub with the next snapshot

- **WHEN** the last snapshot sent had no `recap` for `t3m`, Claude Code then writes an `away_summary` line for its session, and no terminal's status changes
- **THEN** the next periodic snapshot is sent and carries the new `recap` for `t3m`

##### Example: recap text cleanup

| content | recap |
| ------- | ----- |
| `下一步請你決定。 (turn off recaps in /config)` | `下一步請你決定。` |
| `下一步請你決定。` | `下一步請你決定。` |
| `  第一行\n第二行\u0007  ` | `第一行第二行` |
| 450 × `字` | 399 × `字` followed by `…` (400 characters) |
| ` (turn off recaps in /config)` | (no recap) |

---
### Requirement: Claude Code directory in snapshots

When building a snapshot, the host agent SHALL set `dir` on each local terminal whose `agent` is `claude-code` to the working directory that `create` would use beside it: from `hc get --json <address>`, `foreground.cwd` when the foreground `argv[0]` ends in `claude`, else the record's `cwd`. The agent SHALL keep, per address, the result of the last successful `hc get` of that address (a directory, or none), SHALL run `hc get` for `dir` only for an address with no kept result, SHALL replace the kept result whenever another `hc get` of that address (such as the recap lookup) succeeds, and SHALL drop it when `hc ls` no longer lists the address. When `hc get` fails, nothing SHALL be kept, so the next snapshot tries again. When `hc get` fails or gives no directory, the terminal SHALL carry no `dir` and the snapshot SHALL still be sent. Terminals whose `agent` is not `claude-code` SHALL never carry `dir`. Merging a `status` event into a terminal record SHALL keep its `dir`. `cwd` SHALL stay the `hc ls` value.

#### Scenario: Directory differs from the terminal's cwd

- **WHEN** `hc ls` lists `t6r` with `agent` `claude-code` and `cwd` `/Users/x/git/pts/newssite`, and `hc get --json t6r` shows `foreground: { argv: ["claude"], cwd: "/Users/x/git/sideproject/myAgent" }`
- **THEN** the snapshot terminal `t6r` has `cwd` `/Users/x/git/pts/newssite` and `dir` `/Users/x/git/sideproject/myAgent`

#### Scenario: One hc get per terminal

- **WHEN** two snapshots are built while `t6r` stays listed and the first found its `dir`
- **THEN** the second snapshot carries the same `dir` without running `hc get` for `dir` again

#### Scenario: Unlisted terminal forgets its directory

- **WHEN** `t6r` disappears from `hc ls` and a later terminal is listed at `t6r`
- **THEN** the agent runs `hc get --json t6r` again for its `dir`

#### Scenario: Failed hc get leaves no directory

- **WHEN** `hc get --json t6r` fails
- **THEN** the snapshot is sent and `t6r` carries no `dir`

#### Scenario: A record without a directory is not read again

- **WHEN** `hc get --json t9` succeeds but gives neither `foreground.cwd` for claude nor `cwd`, and later snapshots are built while `t9` stays listed
- **THEN** `t9` carries no `dir` and no further `hc get` runs for its `dir`

#### Scenario: Shell terminal carries no directory

- **WHEN** `hc ls` lists `t2` with `agent` `zsh`
- **THEN** the snapshot terminal `t2` has no `dir` and no `hc get` runs for it

#### Scenario: Status event keeps the directory

- **WHEN** the last record for `t6r` has `dir` `/Users/x/git/sideproject/myAgent`, and `hc events` emits a status event for `t6r` with state `working`
- **THEN** the `status` frame for `t6r` has status `working` and the same `dir`

<!-- @trace
source: create-on-any-host
updated: 2026-12-10
code:
  - agent/src/allowlist.ts
  - worker/src/hub.ts
  - agent/src/terminals.ts
  - agent/src/agent.ts
  - demo/check.mjs
  - worker/src/dashboard/model.ts
  - agent/src/main.ts
  - demo/mock-agent.mjs
  - shared/protocol.ts
  - worker/public/style.css
  - worker/src/dashboard/issues.ts
  - worker/public/index.html
  - worker/src/dashboard/main.ts
tests:
  - worker/test/hub.test.ts
  - worker/test/create.test.ts
  - agent/test/allowlist.test.ts
  - agent/test/connection.test.ts
  - worker/test/issues.test.ts
-->

---
### Requirement: Session report in snapshots

When building a snapshot, the host agent SHALL look up, for each local terminal whose `agent` is `claude-code`, the transcript found as in "Claude Code recap in snapshots", and within its last 4 MiB SHALL take the last line that parses as a JSON object with `type` `assistant`, `isSidechain` not `true`, a `uuid` matching `^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`, a `timestamp` that parses as a date, and a `message.content` array whose `text` items, joined with `\n`, contain a line that is exactly ```` ```csr-report ````. From the last such fence up to the next line that is exactly ```` ``` ````, the content SHALL be parsed as one JSON object and checked against the block format of session-report "Report block convention". When it passes, the terminal SHALL carry `report` with `id` (the line's `uuid`), `at` (the parsed `timestamp`, epoch milliseconds), and the block's fields after these bounds: `summary` at most 600 characters, every other string at most 200 characters (option strings at most 80, `url` at most 500 and kept only when it starts with `https://`), each cut string ending in `…`; at most 20 `commits` (each `sha` matching `^[0-9a-f]{7,40}$`), 10 `verification`, 10 `blockers`, and 5 `decisions` each with 2 to 4 `options`, extra entries dropped; control characters removed except `\n` in `summary`. When the content does not parse or fails a type check, the terminal SHALL carry `reportInvalid` set to the line's timestamp in epoch milliseconds and no `report`. When the report id is recorded as posted (see "Post a session report to its issue"), `report.postedUrl` SHALL be the recorded URL; when `post` is `"posted"`, `report.postedUrl` SHALL be `url`. Lookup failures SHALL leave both fields off without an error frame. Merging a `status` event SHALL keep `report` and `reportInvalid`, and a change in them alone SHALL make the next periodic snapshot differ, as for recaps.

#### Scenario: Report found

- **WHEN** the last assistant line with a `csr-report` fence in `t4w`'s transcript has `uuid` `41c4077e-0bfa-4794-b191-424c06fb41b1`, `timestamp` `2026-12-14T11:02:57.626Z`, and the block `{"issue":12,"summary":"完成","commits":[],"verification":[],"blockers":[],"decisions":[],"post":"review"}`
- **THEN** the snapshot terminal `t4w` carries `report` with `id` `41c4077e-0bfa-4794-b191-424c06fb41b1`, `at` `1797246177626`, `issue` `12`, `summary` `完成` and `post` `review`, and no `postedUrl`

#### Scenario: Broken block is flagged

- **WHEN** the latest fenced block reads `{"issue":12,"summary":` and stops
- **THEN** the terminal carries `reportInvalid` and no `report`, and the snapshot is still sent

#### Scenario: Later messages without a block keep the report

- **WHEN** Claude writes a report and then two more assistant messages without a `csr-report` fence
- **THEN** the terminal still carries that report

##### Example: block checks

| Block content | Result |
| ------------- | ------ |
| `issue` `12`, all arrays present, `post` `review` | `report` |
| `issue` `null`, `post` `none` | `report` |
| `issue` `"12"` (string) | `reportInvalid` |
| `post` `posted` without `url` | `reportInvalid` |
| `decisions` item with 1 option | `reportInvalid` |
| 30 commits | `report` with the first 20 |
| `sha` `zzz1234` | `reportInvalid` |

---
### Requirement: Post a session report to its issue

For `post-report`, after the target check, the host agent SHALL read the target's current report as in "Session report in snapshots" and SHALL reply `error: "report_changed"` when there is none or its `id` differs from the frame's `text`, and `error: "no_issue"` when its `issue` is `null`. When the report already has a `postedUrl` or its id is recorded as posted, it SHALL reply `ok: true` with `data: { "url" }` and post nothing. Otherwise it SHALL find root and provider as steps 1–2 of "List assigned issues for a session's repository", in the directory `create` uses for the target, build the body as in session-report "Issue comment format" with the `<!-- csr-report <id> -->` line, and run in root, with the same shell, timeout, cap and environment rules: GitHub `gh issue comment <issue> --body <body>`; GitLab `glab issue note <issue> --message <body>`, `<issue>` and `<body>` each one argv element. On exit 0 it SHALL record the id with the first `https://` URL printed on stdout (or `""`) in `~/.config/claude-session-remote/posted-reports.json`, keeping the latest 500 ids, and reply `ok: true` with `data: { "url" }`. A non-zero exit, timeout, cap overflow or missing repository SHALL reply `error: "post_failed"` with a detail of at most 500 characters and record nothing. Two `post-report` frames for the same id SHALL never both run the tool; the second SHALL receive the first one's result.

#### Scenario: Post a review report on GitHub

- **WHEN** `t4w` carries report `41c4077e-…` for issue `12` with `post` `review`, origin is on github.com, the agent receives `{ "action": "post-report", "target": "t4w", "text": "41c4077e-0bfa-4794-b191-424c06fb41b1" }`, and `gh` prints `https://github.com/fripig/myAgent/issues/12#issuecomment-1`
- **THEN** it ran `gh issue comment 12 --body <body>` with the body starting `<!-- csr-report 41c4077e-0bfa-4794-b191-424c06fb41b1 -->`, replies `ok: true` with that URL, and the next snapshot's report has `postedUrl` set to it

#### Scenario: Stale press

- **WHEN** the frame's `text` names a report that a newer report has replaced
- **THEN** it replies `error: "report_changed"` and runs no tool

#### Scenario: Second press posts nothing

- **WHEN** a report was posted and the agent restarts and then receives `post-report` for the same id
- **THEN** it replies `ok: true` with the recorded URL and runs no `gh` or `glab`

#### Scenario: Post fails

- **WHEN** `glab issue note` exits 1 with stderr `401 Unauthorized`
- **THEN** it replies `error: "post_failed"` with detail `401 Unauthorized` and records nothing

---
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

<!-- @trace
source: skill-hints-in-prompt
updated: 2026-12-15
code:
  - demo/shoot.mjs
  - worker/public/style.css
  - worker/tsconfig.json
  - shared/protocol.ts
  - worker/src/dashboard/main.ts
  - docs/images/answer-flow.webp
  - docs/images/skills.png
  - worker/package.json
  - docs/images/answer.png
  - demo/check.mjs
  - docs/images/skills-panel.png
  - worker/src/dashboard/skills.ts
  - demo/run.sh
  - worker/vitest.config.ts
  - agent/src/allowlist.ts
  - worker/public/index.html
  - demo/mock-agent.mjs
  - README.md
  - worker/tsconfig.dashboard.json
  - agent/src/skills.ts
tests:
  - agent/test/allowlist.test.ts
  - agent/test/skills.test.ts
  - worker/test/skills.test.ts
-->

---
### Requirement: Claude account folder per launcher

A launcher in the host config MAY carry `configDir`, a string of 1 to 1024 characters without NUL that is either an absolute path or starts with `~/` (where `~` is the agent's home). It SHALL be allowed only on a Claude launcher, and the path SHALL resolve to an existing directory when the agent starts; otherwise the agent SHALL stop at start with a message naming `launchers[<i>].configDir`, before it connects to the hub. `configDir` SHALL NOT be sent to the hub. Creating a session with a launcher that has `configDir` SHALL run `hc run` with the same arguments as for any Claude launcher except that the program after `--` SHALL be `/bin/zsh -lc 'export CLAUDE_CONFIG_DIR="$1"; shift; exec claude "$@"' csr <resolved configDir>` followed by the launcher's extra arguments, `-n <name>` and the prompt as before; a launcher without `configDir` SHALL use the existing argv unchanged. For the recap, session report and session-file lookups of "Claude Code recap in snapshots" and "Session report in snapshots", the agent SHALL consider the config folders `<home>/.claude` and then each distinct resolved `configDir` in launcher order: for a pid it SHALL use the first folder containing `sessions/<pid>.json` and look for the transcript only under that folder's `projects`, with the same path checks as for `<home>/.claude`; a Claude Code process SHALL count as having a session when any of those folders contains `sessions/<pid>.json`.

#### Scenario: Session started under another account

- **WHEN** `agent.json` lists `{ "id": "claude-work", "label": "Claude Code（公司）", "argv": ["claude"], "configDir": "~/.claude-work" }`, the home is `/Users/x`, `/Users/x/.claude-work` is a directory, and the page sends `create` with `launcher: "claude-work"`, `target` `t4w` and `text` `修 bug`
- **THEN** the agent runs `hc run` with, after `--`, `/bin/zsh -lc 'export CLAUDE_CONFIG_DIR="$1"; shift; exec claude "$@"' csr /Users/x/.claude-work -n 修 bug`

#### Scenario: Recap from the other folder

- **WHEN** a Claude Code terminal's `foreground.pid` is `512`, `/Users/x/.claude/sessions/512.json` does not exist, and `/Users/x/.claude-work/sessions/512.json` names a session whose transcript is under `/Users/x/.claude-work/projects/-Users-x-git-a/`
- **THEN** the snapshot carries that transcript's recap and report, and no folder under `/Users/x/.claude/projects` is searched for it

#### Scenario: Missing folder stops the agent

- **WHEN** `agent.json` lists a Claude launcher with `configDir` `~/.claude-nope` and that path does not exist
- **THEN** the agent exits at start with a message naming `launchers[0].configDir` and does not connect

##### Example: configDir checks

| launcher | configDir | Result |
| -------- | --------- | ------ |
| `claude` argv `["claude"]` | (absent) | today's argv |
| `claude` argv `["claude"]` | `~/.claude-work` (exists) | resolved `/Users/x/.claude-work` |
| `claude` argv `["/opt/bin/claude", "--model", "opus"]` | `/Users/x/acct2` (exists) | resolved `/Users/x/acct2` |
| `claude` argv `["claude"]` | `.claude-work` | exit: not absolute or `~/` |
| `claude` argv `["claude"]` | `~/.claude-nope` (missing) | exit: not a directory |
| `codex` argv `["codex"]` | `~/.claude-work` | exit: only on Claude launchers |
| `claude` argv `["claude"]` | `""` | exit |

---
### Requirement: Report skill notice for account folders

For each Claude launcher, the host agent SHALL check whether `<folder>/skills/csr-report/SKILL.md` exists, following symbolic links, where `<folder>` is the launcher's resolved `configDir`, or `<home>/.claude` when it has none. At start it SHALL log one line for each launcher whose folder lacks it, naming the launcher id, the folder, and the command `mkdir -p <folder>/skills && ln -s <repo>/skills/csr-report <folder>/skills/csr-report`, where `<repo>` is the repository checkout the agent runs from; the agent SHALL still start. Each snapshot SHALL re-check and set `reportSkill: false` on the `launchers` entry of every Claude launcher whose folder lacks it, and SHALL leave `reportSkill` out otherwise; no path SHALL be sent.

#### Scenario: Account folder without the skill

- **WHEN** the launcher `claude-work` has `configDir` `/Users/x/.claude-work` and `/Users/x/.claude-work/skills/csr-report/SKILL.md` does not exist
- **THEN** the start log names `claude-work`, `/Users/x/.claude-work` and the `ln -s` command, and the snapshot lists `{ "id": "claude-work", "label": "Claude Code（公司）", "reportSkill": false }`

#### Scenario: Skill installed while running

- **WHEN** the owner then links the skill into `/Users/x/.claude-work/skills/csr-report`
- **THEN** the next snapshot lists `claude-work` without `reportSkill`

---
### Requirement: Claude Code session name in snapshots

When building a snapshot, the host agent SHALL, for each local terminal whose `agent` is `claude-code`, read the Claude Code session file found as in "Claude Code recap in snapshots" (the first config folder holding `sessions/<pid>.json` for the terminal's `foreground.pid`) and SHALL set the terminal's `sessionName` when that file parses as a JSON object whose `nameSource` is `user` or `auto` and whose `name` is a string that is non-empty after cleanup. Cleanup SHALL remove control characters, trim surrounding whitespace, and cut the result to at most 200 characters (`LIMITS.maxClaudeSessionNameChars`), the last of which SHALL be `…` when it was cut. The session name SHALL be read from the session file on every snapshot, independent of whether the transcript changed, and SHALL NOT require a transcript to exist. When the file is missing, does not parse, has any other `nameSource` (such as `derived`) or none, or yields an empty name, the terminal SHALL carry no `sessionName` and the snapshot SHALL still be sent without an error frame. Terminals whose `agent` is not `claude-code`, and terminals started by a tagged launcher, SHALL never carry `sessionName`. Merging a `status` event into a terminal record SHALL keep its `sessionName`. A change in `sessionName` alone SHALL NOT send a `status` frame; it SHALL make the next periodic snapshot differ from the last one sent, so that snapshot is sent.

#### Scenario: Name set by the owner reaches the hub

- **WHEN** `hc get --json t3` shows `foreground.pid` `64265` and `~/.claude/sessions/64265.json` has `name` `daily-issue-report-history` and `nameSource` `user`
- **THEN** the snapshot terminal `t3` has `sessionName` `daily-issue-report-history`

#### Scenario: Folder-derived name is left out

- **WHEN** the session file of terminal `t2f` has `name` `newssite-34` and `nameSource` `derived`
- **THEN** the snapshot terminal `t2f` carries no `sessionName`

#### Scenario: Session file of another account

- **WHEN** a launcher has `configDir` `~/.claude-work`, `~/.claude/sessions/5001.json` does not exist, and `~/.claude-work/sessions/5001.json` has `name` `安全性套件升版清單` and `nameSource` `auto`
- **THEN** the terminal whose `foreground.pid` is `5001` carries `sessionName` `安全性套件升版清單`

#### Scenario: Rename reaches the hub with the next snapshot

- **WHEN** the last snapshot sent had `sessionName` `A` for `t3`, the owner runs `/rename B` in that session, and no terminal's status changes
- **THEN** the next periodic snapshot is sent and carries `sessionName` `B` for `t3`

#### Scenario: Status event keeps the session name

- **WHEN** the last record for `t3` has `sessionName` `A` and `hc events` emits a status event for `t3` with state `working`
- **THEN** the `status` frame for `t3` has status `working` and `sessionName` `A`

##### Example: session name cleanup

| nameSource | name | sessionName |
| ---------- | ---- | ----------- |
| `user` | `daily-issue-report-history` | `daily-issue-report-history` |
| `auto` | `  Orca 工作流軟體替代可能 ` | `Orca 工作流軟體替代可能` |
| `user` | `a\u0007b` | `ab` |
| `user` | 250 × `x` | 199 × `x` followed by `…` |
| `user` | `   ` | (no sessionName) |
| `derived` | `projects-7f` | (no sessionName) |
| (absent) | `x` | (no sessionName) |
| `user` | `42` (a number) | (no sessionName) |
