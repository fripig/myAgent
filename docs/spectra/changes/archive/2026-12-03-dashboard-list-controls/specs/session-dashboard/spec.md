## REMOVED Requirements

### Requirement: Sessions grouped by host and labelled by Herdr name

**Reason**: Grouping is no longer fixed to host; replaced by "Sessions grouped by a selectable key and labelled by Herdr name", which keeps the claude-code-only listing and the label rule.

**Migration**: Choose the host grouping in the list controls to get the former layout.

## MODIFIED Requirements

### Requirement: Errors and offline state are visible

The dashboard SHALL show a host status line listing every host it has heard of with its online or offline state, SHALL mark every row of a host whose latest `agent` frame says `online: false` as stale and disable the input controls for that host's terminals, keeping its last snapshot visible, and SHALL leave other hosts' controls enabled. When grouping by host, it SHALL also mark that host's group "offline" and show the group even when the filters leave it no rows. It SHALL display the `error` code of any failed `result`. A command with no `result` within 15 seconds SHALL be shown as timed out.

#### Scenario: One host goes offline

- **WHEN** the page receives `{ "type": "agent", "host": "macbook", "online": false }` while `macmini` is online
- **THEN** the host status line shows `macbook` offline and `macmini` online, `macbook` rows remain listed and are marked stale with their controls disabled, and `macmini` sessions stay usable

#### Scenario: Offline host under host grouping

- **WHEN** the owner groups by host, `macbook` is offline, and the text filter matches no `macbook` session
- **THEN** the `macbook` group header is still shown, marked offline, with no rows

#### Scenario: Refused command

- **WHEN** a `result` arrives with `ok: false, error: "target_not_allowed"`
- **THEN** the page shows `target_not_allowed` next to the selected session

## ADDED Requirements

### Requirement: Sessions grouped by a selectable key and labelled by Herdr name

The dashboard SHALL list only terminals whose `agent` is `claude-code`, SHALL label each terminal with its `where` value, else its `name`, else the last path segment of its `cwd`, and show its `status`. It SHALL group the listed terminals by one of three keys chosen by the owner: host (the `host` of the snapshot or status frame that reported them), workspace, or status. The default key SHALL be workspace. The workspace of a terminal SHALL be the trimmed text of `where` before the first ` / ` (the whole `where` when it contains no ` / `), else its `name`, else the last path segment of its `cwd`, else its address. Host and workspace groups SHALL be ordered A→Z; status groups SHALL be ordered blocked, working, idle, done, then any other status. When the key is not host, each row SHALL show its host.

#### Scenario: Two hosts

- **WHEN** host `macbook` reports `t4w` (claude-code) and `t2` (zsh), host `macmini` reports `t1` (claude-code), and the owner groups by host
- **THEN** the page shows `t4w` under `macbook` and `t1` under `macmini`, and does not show `t2`

#### Scenario: Default workspace grouping across hosts

- **WHEN** host `macbook` reports `t4c` with `where` `newssite / Claude Code` and `t48` with `where` `newssite / #303 GeneApi`, host `macmini` reports `t1` with `where` `openab / 1`, and the owner has never chosen a grouping
- **THEN** the page shows a group `newssite` containing `t48` and `t4c` and a group `openab` containing `t1`, each row showing its host

#### Scenario: Group by status

- **WHEN** the owner groups by status and the terminals have statuses `done`, `blocked`, `idle` and `working`
- **THEN** the groups appear in the order blocked, working, idle, done

##### Example: label fallback

| where | name | cwd | Label |
| ----- | ---- | --- | ----- |
| `newssite / #303 GeneApi` | (absent) | `/Users/x/git/pts/newssite` | `newssite / #303 GeneApi` |
| (absent) | `csr-test` | `/tmp/csr-test` | `csr-test` |
| (absent) | (absent) | `/Users/x/git/pts/newssite` | `newssite` |

##### Example: workspace key

| where | name | cwd | Workspace |
| ----- | ---- | --- | --------- |
| `newssite / #303 GeneApi` | (absent) | `/Users/x/git/pts/newssite` | `newssite` |
| `pts news site / main` | (absent) | `/Users/x/git/pts/news_site` | `pts news site` |
| `solo` | (absent) | `/tmp` | `solo` |
| (absent) | `csr-test` | `/tmp/csr-test` | `csr-test` |
| (absent) | (absent) | `/Users/x/git/pts/newssite` | `newssite` |

---
### Requirement: Filter the session list

The dashboard SHALL offer a text search, a multi-select status filter (blocked, working, idle, done), a multi-select host filter listing every known host, and a "hide idle" switch, and SHALL show only the listed terminals that pass every active filter. The text search SHALL match, case-insensitively, a substring of the label, `cwd`, address or host after trimming the query; an empty query SHALL NOT filter. An empty status or host selection SHALL NOT filter. "Hide idle" SHALL hide terminals whose status is `idle` or `done`. The page SHALL show the count of shown terminals out of all listed terminals, SHALL show 沒有符合條件的 session when no terminal passes, and SHALL offer a clear button, enabled only while any filter is active, that resets the query, status filter, host filter and hide-idle switch without changing grouping or sort. Filters SHALL NOT remove any terminal from the "Needs input" group.

#### Scenario: Text search across fields

- **WHEN** the owner types `ARGOCD` and terminals `t4f` (`where` `pts-argocd / #23 …`), `t2f` (`cwd` `/Users/x/git/pts/newssite`, `where` `pts-argocd / 1`) and `t4w` (`where` `myAgent / 1`, `cwd` `/Users/x/git/sideproject/myAgent`) are listed
- **THEN** `t4f` and `t2f` are shown, `t4w` is hidden, and the count reads 2 / 3

#### Scenario: Filters combine

- **WHEN** the owner selects status `working`, selects host `macmini`, and macbook reports one `working` terminal while macmini reports one `working` and one `done` terminal
- **THEN** only the macmini `working` terminal is shown

#### Scenario: Hide idle keeps blocked pinned

- **WHEN** the owner turns on "hide idle", filters status to `working`, and terminal `t6` has status `blocked`
- **THEN** `t6` is absent from the filtered groups but still appears in the "Needs input" group

#### Scenario: Clear filters

- **WHEN** the owner has query `news`, status `done`, and hide-idle on, with grouping by status, and presses the clear button
- **THEN** every listed terminal is shown again, grouping stays by status, and the clear button is disabled

---
### Requirement: Sort sessions within groups

The dashboard SHALL sort the rows inside each group by one of three orders chosen by the owner: name (label A→Z), status (blocked, working, idle, done, then any other status), or turn (the terminal's `turn` from high to low). The default order SHALL be name. Ties SHALL break by label, then host, then address.

#### Scenario: Sort by turn

- **WHEN** a group holds `t2d` (turn 84), `t48` (turn 27) and `t4c` (turn 95) and the owner sorts by turn
- **THEN** the rows appear as `t4c`, `t2d`, `t48`

#### Scenario: Sort by status

- **WHEN** a group holds `a` (done), `b` (working), `c` (idle) and `d` (blocked) and the owner sorts by status
- **THEN** the rows appear as `d`, `b`, `c`, `a`

---
### Requirement: List preferences remembered per browser

The dashboard SHALL store the grouping, sort, status filter, host filter and hide-idle choices in the browser's `localStorage` under the key `csr.listPrefs` as JSON with `"v": 1`, SHALL restore them when the page loads, and SHALL NOT store the search text. A missing or invalid stored field SHALL fall back to its default (workspace grouping, name sort, no status or host filter, hide-idle off) without discarding the valid fields. Failure to read or write `localStorage` SHALL NOT break the page.

#### Scenario: Choice survives reload

- **WHEN** the owner groups by status, sorts by turn, types `news`, and reloads the page
- **THEN** the list is grouped by status and sorted by turn, and the search box is empty

##### Example: stored value parsing

| Stored text | Restored groupBy | Restored sortBy | Restored hideIdle |
| ----------- | ---------------- | --------------- | ----------------- |
| (absent) | workspace | name | false |
| `not json` | workspace | name | false |
| `{"v":1,"groupBy":"status","sortBy":"bogus","hideIdle":true}` | status | name | true |
| `{"v":1,"groupBy":"host","sortBy":"turn","statuses":["done",7],"hosts":["macmini"],"hideIdle":"yes"}` | host | turn | false |
