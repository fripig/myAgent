## MODIFIED Requirements

### Requirement: Target restricted to live local Claude Code terminals

Before every `read`, `send`, `key`, `interrupt`, `create` without `cwd`, `close`, `issues`, `spectra`, or `spectra-doc`, the host agent SHALL run `hc ls --json` and SHALL proceed only if `target` matches `^t[0-9a-z]+$` and names a terminal with `state` equal to `live` that either has `agent` equal to `claude-code` or appears in `hc ls --json --label csr.launcher=<id>` for the id of a tagged launcher in the host's config; otherwise it SHALL reply with `error: "target_not_allowed"`. A `create` that carries a `cwd` field SHALL skip this check and SHALL be checked as described in "Create a Claude Code session beside an existing one".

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

##### Example: target checks

| target | hc ls entry | Result |
| ------ | ----------- | ------ |
| `t4x` | agent `claude-code`, state `live` | allowed |
| `t2` | agent `zsh`, state `live` | `target_not_allowed` |
| `macmini/t1` | agent `claude-code`, state `live` (seen over the machine link) | `target_not_allowed` |
| `t70` | agent null, state `live`, listed under `csr.launcher=codex` with `codex` configured | allowed |
| `t9z` | not listed | `target_not_allowed` |
| `t4w; rm -rf ~` | (pattern fails) | `target_not_allowed` |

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

## ADDED Requirements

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
