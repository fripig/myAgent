## ADDED Requirements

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
