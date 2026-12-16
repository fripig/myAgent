## ADDED Requirements

### Requirement: Claude Code session name on session rows and the panel

When a listed terminal carries a non-empty string `sessionName` and its label does not contain that string (case-sensitive substring), its session row's second line SHALL show `sessionName` directly after the host (first when the host is not shown), before the launcher label and the status message or address, joined with ` · `. The session panel of the selected terminal SHALL show the same `sessionName` in its meta line after the host, under the same condition. The session name SHALL be inserted as text, never parsed as HTML. The session name SHALL NOT change the row's label, status, grouping, sorting, or the "Needs input" group membership. A terminal without a non-empty `sessionName` SHALL show its second line and panel meta line as before this requirement.

#### Scenario: Row shows the session name

- **WHEN** host `macbook2` reports `t3` (claude-code, `where` `reports / 1`, status `done`) with `sessionName` `daily-issue-report-history`, and the list is grouped by workspace
- **THEN** the row for `t3` keeps its label `reports / 1` and its second line reads `macbook2 · daily-issue-report-history · t3`

#### Scenario: Name already in the label is not repeated

- **WHEN** a terminal has `where` `newssite / #319 前台舊版型` and `sessionName` `#319 前台舊版型`
- **THEN** its second line does not contain the session name

#### Scenario: Panel shows the session name

- **WHEN** the owner selects `t3` on `macbook2` with `sessionName` `daily-issue-report-history` and status `done`
- **THEN** the panel meta line reads `macbook2 · daily-issue-report-history · t3 · done`

#### Scenario: Older agent without a session name

- **WHEN** a host's agent sends terminals without `sessionName`
- **THEN** their rows and panel meta lines are the same as before this change

#### Scenario: Markup in a session name is shown as text

- **WHEN** a terminal's `sessionName` is `<b>x</b>`
- **THEN** the row shows the characters `<b>x</b>` and no `b` element is created

## MODIFIED Requirements

### Requirement: Filter the session list

The dashboard SHALL offer a text search, a multi-select status filter (blocked, working, idle, done), a multi-select host filter listing every known host, and a "hide idle" switch, and SHALL show only the listed terminals that pass every active filter. The text search SHALL match, case-insensitively, a substring of the label, `cwd`, address, host or `sessionName` (when present) after trimming the query; an empty query SHALL NOT filter. An empty status or host selection SHALL NOT filter. "Hide idle" SHALL hide terminals whose status is `idle` or `done`. The page SHALL show the count of shown terminals out of all listed terminals, SHALL show 沒有符合條件的 session when no terminal passes, and SHALL offer a clear button, enabled only while any filter is active, that resets the query, status filter, host filter and hide-idle switch without changing grouping or sort. Filters SHALL NOT remove any terminal from the "Needs input" group.

#### Scenario: Text search across fields

- **WHEN** the owner types `ARGOCD` and terminals `t4f` (`where` `pts-argocd / #23 …`), `t2f` (`cwd` `/Users/x/git/pts/newssite`, `where` `pts-argocd / 1`) and `t4w` (`where` `myAgent / 1`, `cwd` `/Users/x/git/sideproject/myAgent`) are listed
- **THEN** `t4f` and `t2f` are shown, `t4w` is hidden, and the count reads 2 / 3

#### Scenario: Text search matches the session name

- **WHEN** the owner types `daily-issue` and terminals `t3` (`where` `reports / 1`, `sessionName` `daily-issue-report-history`) and `t4w` (`where` `myAgent / 1`, no `sessionName`) are listed
- **THEN** `t3` is shown, `t4w` is hidden, and the count reads 1 / 2

#### Scenario: Filters combine

- **WHEN** the owner selects status `working`, selects host `macmini`, and macbook reports one `working` terminal while macmini reports one `working` and one `done` terminal
- **THEN** only the macmini `working` terminal is shown

#### Scenario: Hide idle keeps blocked pinned

- **WHEN** the owner turns on "hide idle", filters status to `working`, and terminal `t6` has status `blocked`
- **THEN** `t6` is absent from the filtered groups but still appears in the "Needs input" group

#### Scenario: Clear filters

- **WHEN** the owner has query `news`, status `done`, and hide-idle on, with grouping by status, and presses the clear button
- **THEN** every listed terminal is shown again, grouping stays by status, and the clear button is disabled
