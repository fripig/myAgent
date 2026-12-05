## ADDED Requirements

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


## MODIFIED Requirements

### Requirement: Target restricted to live local Claude Code terminals

Before every `read`, `send`, `key`, `interrupt`, `create`, `close`, `issues`, `spectra`, or `spectra-doc`, the host agent SHALL run `hc ls --json` and SHALL proceed only if `target` matches `^t[0-9a-z]+$` and names a terminal with `state` equal to `live` that either has `agent` equal to `claude-code` or appears in `hc ls --json --label csr.launcher=<id>` for the id of a tagged launcher in the host's config; otherwise it SHALL reply with `error: "target_not_allowed"`.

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

##### Example: target checks

| target | hc ls entry | Result |
| ------ | ----------- | ------ |
| `t4x` | agent `claude-code`, state `live` | allowed |
| `t2` | agent `zsh`, state `live` | `target_not_allowed` |
| `macmini/t1` | agent `claude-code`, state `live` (seen over the machine link) | `target_not_allowed` |
| `t70` | agent null, state `live`, listed under `csr.launcher=codex` with `codex` configured | allowed |
| `t9z` | not listed | `target_not_allowed` |
| `t4w; rm -rf ~` | (pattern fails) | `target_not_allowed` |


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


### Requirement: Create a Claude Code session beside an existing one

For `create`, after the target check, the host agent SHALL accept an optional `text` as the session name only if it is 1 to 64 characters with no control characters (tab and newline included), otherwise replying `error: "text_not_allowed"`. It SHALL accept an optional `issue` only if it is an integer from 1 to 999999, otherwise replying `error: "text_not_allowed"`. It SHALL resolve the launcher: an absent `launcher` means `defaultLauncher`, or the built-in `claude` launcher when `issue` is given; a `launcher` that is not a string naming an id in the host's list, or a tagged launcher together with `issue`, SHALL be refused with `error: "launcher_not_allowed"` without running `hc get` or `hc run`. It SHALL count the live local terminals that are allowed targets (`claude-code`, or tagged with a configured launcher id) and SHALL reply `error: "session_limit"` without running `hc run` when the count is at least `LIMITS.maxClaudeSessions` (40). Otherwise it SHALL run `hc get --json <target>`, take the working directory as `foreground.cwd` when the foreground `argv[0]` ends in `claude`, else the record's `cwd`, and SHALL run exactly, for a Claude launcher with argv `[claude, a1…an]`, `hc run --bg --json --no-parent --cwd <dir> [--label herdr.space=<id>] -- /bin/zsh -lc 'exec claude "$@"' csr a1…an [-n <name>] [<prompt>]` (the built-in launcher has no `a1…an`, giving today's argv), and for a tagged launcher with id `<lid>` and argv `[p, a1…an]`, `hc run --bg --json --no-parent --cwd <dir> [--label herdr.space=<id>] --label csr.launcher=<lid> [--label csr.name=<name>] -- /bin/zsh -lc 'exec "$@"' csr p a1…an`, where `--label herdr.space=<id>` is present only when the target's labels include `herdr.space` (copying its value), `[-n <name>]` and `[--label csr.name=<name>]` only when a name was given, and `<prompt>` only when `issue` was given. The prompt SHALL be one argv element built by the agent from `issue` and the provider of `<dir>` (`git remote get-url origin` run in `<dir>` matching `github.com` → GitHub, anything else or a failure → GitLab):

- GitHub: ``請先用 `gh issue view <issue> --json title,body,labels,comments` 讀取 issue #<issue> 的內容與留言，摘要需求、驗收條件與待釐清的地方。摘要完先停下來等我指示，不要開始改程式碼。``
- GitLab: ``請先用 `glab issue view <issue> --comments` 讀取 issue #<issue> 的內容與留言，摘要需求、驗收條件與待釐清的地方。摘要完先停下來等我指示，不要開始改程式碼。``

It SHALL reply `ok: true` with `data: { "address": <new address> }` taken from the `hc run` output, followed by a fresh `snapshot` frame, and `error: "hc_failed"` when `hc run` fails, times out or prints no address. The browser's frame SHALL NOT supply the directory, program, arguments, labels or prompt text; it supplies at most a launcher id.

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

