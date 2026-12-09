## ADDED Requirements

### Requirement: Claude Code recap on session rows and the panel

When a listed terminal carries a non-empty string `recap`, its session row SHALL show, below the row's existing lines, one more line holding the recap text clamped to two visual lines with an ellipsis when longer, followed by its age when `recapAt` is a finite number. The session panel of the selected terminal SHALL show the full recap with the same age. A terminal without a non-empty `recap` SHALL show no recap line in its row and no recap in the panel. The recap text SHALL be inserted as text, never parsed as HTML. The age SHALL be computed from `recapAt` and the browser's current time when the list or panel is rendered, and SHALL read `剛剛` under 1 minute, `N 分鐘前` under 60 minutes, `N 小時前` under 24 hours, and `N 天前` otherwise, with N rounded down; a `recapAt` in the future SHALL read `剛剛`. The recap SHALL NOT change the row's label, status, grouping, sorting or filtering.

#### Scenario: Row shows recap and age

- **WHEN** host `macbook` reports `t3m` (claude-code, `where` `2026-election / #37`) with `recap` `目標是清理 Spectra change。` and `recapAt` 3 hours and 10 minutes before now
- **THEN** the row for `t3m` keeps its label `2026-election / #37` and shows a recap line reading `目標是清理 Spectra change。` and `3 小時前`

#### Scenario: No recap, no line

- **WHEN** a listed terminal has no `recap`
- **THEN** its row shows no recap line and the panel shows no recap when it is selected

#### Scenario: Markup in a recap is shown as text

- **WHEN** a terminal's `recap` is `<img src=x onerror=alert(1)>`
- **THEN** the row shows the characters `<img src=x onerror=alert(1)>` and no image element is created

#### Scenario: Full recap in the panel

- **WHEN** the owner selects a terminal whose `recap` is longer than two lines of its row
- **THEN** the panel shows the whole recap and its age

##### Example: recap age

| now − recapAt | Age |
| ------------- | --- |
| 20 seconds | `剛剛` |
| −5 minutes (future) | `剛剛` |
| 1 minute | `1 分鐘前` |
| 59 minutes 59 seconds | `59 分鐘前` |
| 60 minutes | `1 小時前` |
| 23 hours 59 minutes | `23 小時前` |
| 24 hours | `1 天前` |
| 75 hours | `3 天前` |
