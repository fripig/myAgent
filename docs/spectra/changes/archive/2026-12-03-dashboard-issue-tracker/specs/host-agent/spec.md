## MODIFIED Requirements

### Requirement: Action allowlist

The host agent SHALL execute only the actions `list`, `read`, `send`, `key`, `interrupt`, `watch`, `unwatch`, `mouse`, `create`, `close`, and `issues`, and SHALL answer any other action with `error: "action_not_allowed"`. It SHALL invoke no `hc` subcommand other than `ls`, `events`, `get`, `read`, `send`, `keys`, `interrupt`, `run`, `kill`, `rm`, and `connect`, passing arguments as an argv array, SHALL never pass `--force` to `hc send`, and SHALL invoke `hc run` only with the fixed argv defined in "Create a Claude Code session beside an existing one". Over an `hc connect` connection it SHALL call only the methods `hello` and `terminal.attach`. Outside `hc`, it SHALL start no program other than `/bin/zsh -lc 'exec "$@"' csr <program> …` with `<program>` one of `git`, `gh`, `glab` and the arguments fixed in "List assigned issues for a session's repository".

#### Scenario: Disallowed action

- **WHEN** the agent receives `{ "type": "cmd", "id": "x", "action": "exec", "text": "ls" }`
- **THEN** it replies `{ "type": "result", "id": "x", "ok": false, "error": "action_not_allowed" }` and runs no `hc` command and no tool

#### Scenario: Connect is used only to attach

- **WHEN** the agent opens a watch stream for `t4x`
- **THEN** the only JSON-RPC methods it sends on that `hc connect` connection are `hello` and `terminal.attach`

---

### Requirement: Target restricted to live local Claude Code terminals

Before every `read`, `send`, `key`, `interrupt`, `create`, `close`, or `issues`, the host agent SHALL run `hc ls --json` and SHALL proceed only if `target` matches `^t[0-9a-z]+$` and names a terminal with `agent` equal to `claude-code` and `state` equal to `live`; otherwise it SHALL reply with `error: "target_not_allowed"`.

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

##### Example: target checks

| target | hc ls entry | Result |
| ------ | ----------- | ------ |
| `t4x` | agent `claude-code`, state `live` | allowed |
| `t2` | agent `zsh`, state `live` | `target_not_allowed` |
| `macmini/t1` | agent `claude-code`, state `live` (seen over the machine link) | `target_not_allowed` |
| `t9z` | not listed | `target_not_allowed` |
| `t4w; rm -rf ~` | (pattern fails) | `target_not_allowed` |

---

### Requirement: Create a Claude Code session beside an existing one

For `create`, after the target check, the host agent SHALL accept an optional `text` as the session name only if it is 1 to 64 characters with no control characters (tab and newline included), otherwise replying `error: "text_not_allowed"`. It SHALL accept an optional `issue` only if it is an integer from 1 to 999999, otherwise replying `error: "text_not_allowed"`. It SHALL count the live local terminals whose `agent` is `claude-code` in the same `hc ls --json` result and SHALL reply `error: "session_limit"` without running `hc run` when the count is at least `LIMITS.maxClaudeSessions` (40). Otherwise it SHALL run `hc get --json <target>`, take the working directory as `foreground.cwd` when the foreground `argv[0]` ends in `claude`, else the record's `cwd`, and SHALL run exactly `hc run --bg --json --no-parent --cwd <dir> [--label herdr.space=<id>] -- /bin/zsh -lc 'exec claude "$@"' csr [-n <name>] [<prompt>]`, where `--label herdr.space=<id>` is present only when the target's labels include `herdr.space` (copying its value), `[-n <name>]` only when a name was given, and `<prompt>` only when `issue` was given. The prompt SHALL be one argv element built by the agent from `issue` and the provider of `<dir>` (`git remote get-url origin` run in `<dir>` matching `github.com` → GitHub, anything else or a failure → GitLab):

- GitHub: ``請先用 `gh issue view <issue> --json title,body,labels,comments` 讀取 issue #<issue> 的內容與留言，摘要需求、驗收條件與待釐清的地方。摘要完先停下來等我指示，不要開始改程式碼。``
- GitLab: ``請先用 `glab issue view <issue> --comments` 讀取 issue #<issue> 的內容與留言，摘要需求、驗收條件與待釐清的地方。摘要完先停下來等我指示，不要開始改程式碼。``

It SHALL reply `ok: true` with `data: { "address": <new address> }` taken from the `hc run` output, followed by a fresh `snapshot` frame, and `error: "hc_failed"` when `hc run` fails, times out or prints no address. The browser's frame SHALL NOT supply the directory, program, arguments, labels or prompt text.

#### Scenario: Session created with a name

- **WHEN** the agent receives `{ "action": "create", "target": "t4w", "text": "fix login" }`, `t4w` is a live `claude-code` terminal whose `hc get` shows `foreground: { argv: ["claude"], cwd: "/Users/x/git/myAgent" }` and labels `{ "herdr.space": "spd42" }`, and `hc run` prints `{ "address": "t5a", "agent": "zsh", "state": "live" }`
- **THEN** it runs `hc run --bg --json --no-parent --cwd /Users/x/git/myAgent --label herdr.space=spd42 -- /bin/zsh -lc 'exec claude "$@"' csr -n "fix login"` and replies `ok: true` with `data: { "address": "t5a" }`

#### Scenario: Sibling outside Herdr desktop

- **WHEN** the target's `hc get` record has no `herdr.space` label and the agent receives a `create` without text
- **THEN** the `hc run` argv contains no `--label` and ends with `csr`

#### Scenario: Shell injection in the name stays one argument

- **WHEN** the agent receives `create` for `t4w` with text `x"; rm -rf ~; echo "`
- **THEN** the `hc run` argv ends with `csr`, `-n`, and that exact text as one element, and no other element contains it

#### Scenario: Cap reached

- **WHEN** `hc ls --json` lists 40 live local `claude-code` terminals and the agent receives a valid `create`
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

## ADDED Requirements

### Requirement: List assigned issues for a session's repository

For `issues`, after the target check, the host agent SHALL take the directory as in `create` (from `hc get --json <target>`) and SHALL run, each as `/bin/zsh -lc 'exec "$@"' csr <program> <args…>` with the given cwd, at most `LIMITS.toolTimeoutMs` (12000 ms) each, stdout capped at `LIMITS.toolMaxBytes` (1048576 bytes), and without `HC_*` environment variables:

1. `git rev-parse --show-toplevel` in the directory → root;
2. `git remote get-url origin` in root → provider: GitHub when the URL matches `github.com` followed by `:` or `/` (case-insensitive), otherwise or on failure GitLab;
3. GitHub: `gh issue list --assignee @me --state open --limit 100 --json number,title,labels,url,updatedAt` in root; GitLab: `glab issue list --assignee=@me --per-page 100 --output json` in root.

It SHALL reply `ok: true` with `data: { "root", "provider": "github" | "gitlab", "board", "issues" }`, where `board` comes from "Issue board from the repository's CLAUDE.md" and each of at most 100 issues is `{ "id", "title", "url", "updatedAt", "status" }`: `id` from `number` (GitHub) or `iid` (GitLab), `url` from `url` or `web_url` kept only when it starts with `https://` (else `""`), `title` with control characters removed, and `status` the first of the issue's labels that is a board status, else `（無狀態）`. It SHALL reply `error: "issues_failed"` with a detail of at most 500 characters when the directory is missing (`no working directory for target`), step 1 fails (`not a git repository`), or step 3 exits non-zero, times out, exceeds the cap, or prints output that is not a JSON array.

#### Scenario: GitHub issues listed

- **WHEN** the agent receives `{ "action": "issues", "target": "t4w" }`, the directory is `/Users/x/git/myAgent/.claude/worktrees/a`, `git rev-parse --show-toplevel` prints `/Users/x/git/myAgent/.claude/worktrees/a`, origin is `https://github.com/fripig/myAgent.git`, and `gh issue list` prints `[{"number":12,"title":"新增登入頁","labels":[{"name":"bug"},{"name":"進行中"}],"url":"https://github.com/fripig/myAgent/issues/12","updatedAt":"2026-12-01T00:00:00Z"}]`
- **THEN** it replies `ok: true` with `provider: "github"`, `root: "/Users/x/git/myAgent/.claude/worktrees/a"` and `issues: [{ "id": 12, "title": "新增登入頁", "url": "https://github.com/fripig/myAgent/issues/12", "updatedAt": "2026-12-01T00:00:00Z", "status": "進行中" }]`

#### Scenario: GitLab issues listed

- **WHEN** origin is `git@gitlab.example.com:team/site.git` and `glab issue list` prints `[{"iid":303,"title":"匯出 CSV","labels":[],"web_url":"https://gitlab.example.com/team/site/-/issues/303","updated_at":"2026-11-30T00:00:00Z"}]`
- **THEN** it ran `glab issue list --assignee=@me --per-page 100 --output json` and replies `provider: "gitlab"` with one issue `{ "id": 303, "status": "（無狀態）", "url": "https://gitlab.example.com/team/site/-/issues/303" }`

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
| labels `["討論中", "進行中"]` with board `進行中, 討論中, 已完成` | `status: "討論中"` |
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
