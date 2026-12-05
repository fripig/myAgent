## MODIFIED Requirements

### Requirement: Sessions grouped by a selectable key and labelled by Herdr name

The dashboard SHALL list only terminals whose `agent` is `claude-code` or that carry a non-empty `launcher`, SHALL label each terminal with its `where` value, else its `name`, else the last path segment of its `cwd`, and show its `status`. It SHALL group the listed terminals by one of three keys chosen by the owner: host (the `host` of the snapshot or status frame that reported them), workspace, or status. The default key SHALL be workspace. The workspace of a terminal SHALL be the trimmed text of `where` before the first ` / ` (the whole `where` when it contains no ` / `), else its `name`, else the last path segment of its `cwd`, else its address. Host and workspace groups SHALL be ordered A→Z; status groups SHALL be ordered blocked, working, idle, done, then any other status. When the key is not host, each row SHALL show its host. A row with a `launcher` SHALL show, in its second line after the host, the `label` that its host's latest snapshot gives for that id (the id itself when the snapshot has no such entry); its empty status SHALL show as `?`.

#### Scenario: Two hosts

- **WHEN** host `macbook` reports `t4w` (claude-code) and `t2` (zsh), host `macmini` reports `t1` (claude-code), and the owner groups by host
- **THEN** the page shows `t4w` under `macbook` and `t1` under `macmini`, and does not show `t2`

#### Scenario: Tagged Codex session listed

- **WHEN** host `macbook` sends a snapshot with `launchers` containing `{ "id": "codex", "label": "Codex" }` and terminals `t70` (agent `""`, status `""`, `launcher` `codex`, name `refactor`) and `t2` (zsh)
- **THEN** the page lists `t70` labelled `refactor` with status `?` and `Codex` in its second line, and does not list `t2`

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


### Requirement: Create a session from a workspace group

While the list is grouped by workspace, the dashboard SHALL show a "＋" button on each workspace group header that has at least one row on an online host, and SHALL NOT show it under host or status grouping. Pressing it SHALL open an inline form with an optional name field limited to 64 characters, a host select listing the online hosts that have a row in the group (A→Z) when there is more than one, an agent select when the chosen host's latest snapshot lists more than one launcher, and 建立 and 取消 buttons. The agent select SHALL list that host's launchers by `label` in snapshot order, SHALL preselect its `defaultLauncher` (the first launcher when the default is missing from the list), and SHALL be rebuilt with the new host's launchers and default whenever the host select changes. 建立 SHALL send a `create` command to the chosen host with `target` set to the first row of that host in the group's current order `text` set to the trimmed name when it is not empty, and `launcher` set to the selected launcher id when the agent select is shown (no `launcher` otherwise), and SHALL show `建立中…` until the result arrives. On `ok: true` it SHALL close the form, show `已建立`, and select the session at `data.address` on that host. On failure or timeout it SHALL keep the form open and show the error code.

#### Scenario: Create in a one-host workspace

- **WHEN** the list is grouped by workspace, group `newssite` holds `t4c` and `t48` on online host `macbook` sorted as `t48`, `t4c`, and the owner presses "＋", types `review #303` and presses 建立
- **THEN** the page sends `{ "action": "create", "host": "macbook", "target": "t48", "text": "review #303" }`, shows `建立中…`, and after a result `{ ok: true, data: { address: "t5a" } }` selects `macbook` `t5a` and shows `已建立`

#### Scenario: Workspace on two hosts

- **WHEN** group `pts news site` holds a row on online `macbook` and a row on online `macmini`
- **THEN** the form shows a host select with `macbook` and `macmini`, and the command goes to the selected host with that host's row as `target`

#### Scenario: Choose Codex

- **WHEN** host `macbook`'s snapshot has `launchers` `[{ claude, "Claude Code" }, { codex, "Codex" }]` and `defaultLauncher` `claude`, the owner opens the form for group `newssite` (first row `t48`), picks `Codex` and presses 建立
- **THEN** the agent select showed `Claude Code` and `Codex` with `Claude Code` preselected, and the page sends `{ "action": "create", "host": "macbook", "target": "t48", "launcher": "codex" }`

#### Scenario: Host change rebuilds the agent select

- **WHEN** the form offers hosts `macbook` (launchers `claude`, `codex`, default `codex`) and `macmini` (launcher `claude` only), and the owner switches from `macbook` to `macmini`
- **THEN** the agent select disappears and the command sent carries no `launcher`

#### Scenario: Launcher refused

- **WHEN** the result is `{ ok: false, error: "launcher_not_allowed" }`
- **THEN** the form stays open and shows `launcher_not_allowed`

#### Scenario: Offline host not offered

- **WHEN** group `openab` holds rows only on `macmini` and `macmini` is offline
- **THEN** the `openab` header shows no "＋"

#### Scenario: Refused create

- **WHEN** the result is `{ ok: false, error: "session_limit" }`
- **THEN** the form stays open and shows `session_limit`

