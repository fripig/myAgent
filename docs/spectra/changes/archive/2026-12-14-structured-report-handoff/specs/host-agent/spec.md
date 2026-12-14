## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: Action allowlist

The host agent SHALL execute only the actions `list`, `read`, `send`, `key`, `interrupt`, `watch`, `unwatch`, `mouse`, `create`, `close`, `issues`, `spectra`, `spectra-doc`, and `post-report`, and SHALL answer any other action with `error: "action_not_allowed"`. It SHALL invoke no `hc` subcommand other than `ls`, `events`, `get`, `read`, `send`, `keys`, `interrupt`, `run`, `kill`, `rm`, and `connect`, passing arguments as an argv array, SHALL never pass `--force` to `hc send`, and SHALL invoke `hc run` only with the fixed argv defined in "Create a Claude Code session beside an existing one". Over an `hc connect` connection it SHALL call only the methods `hello` and `terminal.attach`. Outside `hc`, it SHALL start no program other than `/bin/zsh -lc 'exec "$@"' csr <program> …` with `<program>` one of `git`, `gh`, `glab` and the arguments fixed in "List assigned issues for a session's repository", "List Spectra changes for a session's repository" and "Post a session report to its issue".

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

### Requirement: Target restricted to live local Claude Code terminals

Before every `read`, `send`, `key`, `interrupt`, `create` without `cwd`, `close`, `issues`, `spectra`, `spectra-doc`, or `post-report`, the host agent SHALL run `hc ls --json` and SHALL proceed only if `target` matches `^t[0-9a-z]+$` and names a terminal with `state` equal to `live` that either has `agent` equal to `claude-code` or appears in `hc ls --json --label csr.launcher=<id>` for the id of a tagged launcher in the host's config; otherwise it SHALL reply with `error: "target_not_allowed"`. A `create` that carries a `cwd` field SHALL skip this check and SHALL be checked as described in "Create a Claude Code session beside an existing one".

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
