## ADDED Requirements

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
