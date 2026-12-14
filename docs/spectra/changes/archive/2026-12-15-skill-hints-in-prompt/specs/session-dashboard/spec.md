## ADDED Requirements

### Requirement: Skill suggestions in the prompt box

When the prompt box text is `/` followed by zero or more non-whitespace characters and the caret is at its end, the dashboard SHALL show a suggestion list attached to the prompt box for the selected session, overlaying the page so that the prompt box does not move; for any other text or caret position it SHALL hide the list. The list SHALL come from a `skills` command for the selected session, sent at most once per session (host and address) for the page's life unless refreshed from the skill panel, and SHALL show `載入中…` while waiting, `無法取得 skill 清單` with the error when the result fails or times out (15000 ms), and `沒有可用的 skill` when no entry matches. Matching SHALL compare the typed query after `/` with entry names case-insensitively, listing names that start with the query before names that only contain it, each part in the result's order, showing at most 8 entries with name and description. `↓` and `↑` SHALL move the highlight, `Enter` or `Tab` SHALL fill the highlighted entry, and `Esc` SHALL hide the list; while the list shows a highlighted entry, `Enter` SHALL NOT submit the prompt. Pressing an entry SHALL fill it. Filling SHALL set the prompt box to exactly `/<name> ` with the caret at the end, hide the list, and SHALL NOT send any command.

#### Scenario: Typing slash suggests skills

- **WHEN** the selected session's skill list holds `spectra-apply`, `spectra-archive` and `deploy`, and the owner types `/spe` into the empty prompt box
- **THEN** the list shows `spectra-apply` and `spectra-archive` and not `deploy`

#### Scenario: Enter fills instead of sending

- **WHEN** the suggestion list shows `spectra-apply` highlighted and the owner presses `Enter`
- **THEN** the prompt box holds `/spectra-apply ` and no `send` command was sent

#### Scenario: List fetched once per session

- **WHEN** the owner types `/`, clears the box, and types `/` again in the same session
- **THEN** exactly one `skills` command was sent for that session

#### Scenario: Older agent

- **WHEN** the `skills` result is `error: "action_not_allowed"`
- **THEN** the list shows `無法取得 skill 清單` and the prompt box still sends what the owner submits

##### Example: matching and ordering

| Entries (result order) | Text | Shown |
| ---------------------- | ---- | ----- |
| `deploy`, `spectra-apply`, `obsidian:defuddle` | `/` | `deploy`, `spectra-apply`, `obsidian:defuddle` |
| `deploy`, `spectra-apply`, `obsidian:defuddle` | `/DEF` | `obsidian:defuddle` |
| `app-review`, `spectra-apply`, `apply` | `/app` | `app-review`, `apply`, `spectra-apply` |
| `deploy` | `/deploy now` | (list hidden) |
| `deploy` | `fix /dep` | (list hidden) |

### Requirement: Skill panel beside the prompt box

The session panel SHALL offer a `Skills` button beside the prompt box. Pressing it SHALL open a skill panel, overlaying the page above the prompt box without moving it, for the selected session that shows the same `skills` result as the suggestion list (using the cached result, or sending `skills` when none is cached), grouped under `專案`, `個人` and `Plugin` by `source` with empty groups hidden, each entry showing its name, `argumentHint` when present, and description. A filter box SHALL keep entries whose name or description contains the typed text case-insensitively. A `重新整理` button SHALL send `skills` again and replace the cached result. Pressing an entry SHALL set the prompt box to exactly `/<name> `, replacing its previous content, close the panel, focus the prompt box, and SHALL NOT send any command. The panel SHALL show the same loading, failure and empty messages as the suggestion list.

#### Scenario: Pick from the panel

- **WHEN** the prompt box holds `hello`, the owner presses `Skills` and presses the entry `csr-report`
- **THEN** the panel closes, the prompt box holds `/csr-report ` and is focused, and no `send` command was sent

#### Scenario: Grouped by source

- **WHEN** the result holds one `project` entry and two `plugin` entries and no `personal` entry
- **THEN** the panel shows the groups `專案` and `Plugin` and no `個人` group

#### Scenario: Refresh replaces the cache

- **WHEN** the owner presses `重新整理` and the new result adds `new-skill`
- **THEN** a second `skills` command was sent and typing `/new` in the prompt box suggests `new-skill`
