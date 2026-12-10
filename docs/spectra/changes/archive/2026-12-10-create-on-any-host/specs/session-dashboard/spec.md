## MODIFIED Requirements

### Requirement: Create a session from a workspace group

While the list is grouped by workspace, the dashboard SHALL show a "＋" button on each workspace group header while at least one host is online, and SHALL NOT show it under host or status grouping. Pressing it SHALL open an inline form with an optional name field limited to 64 characters, a host select listing every online host (A→Z) when more than one host is online, a 目錄 field shown only when the chosen host has no row in the group, an agent select when the chosen host's latest snapshot lists more than one launcher, and 建立 and 取消 buttons. The host select SHALL preselect the first host (A→Z) that has a row in the group on an online host, else the first listed host. The 目錄 field SHALL be prefilled, each time it becomes shown, with the `dir` of the group's first row in the group's current order, or that row's `cwd` when it has no `dir`, and 建立 SHALL be disabled while the 目錄 field is shown and empty after trimming. The agent select SHALL list that host's launchers by `label` in snapshot order, SHALL preselect its `defaultLauncher` (the first launcher when the default is missing from the list), and SHALL be rebuilt with the new host's launchers and default whenever the host select changes. 建立 SHALL send a `create` command to the chosen host with, when that host has a row in the group, `target` set to the first row of that host in the group's current order, and otherwise `cwd` set to the trimmed 目錄 value and no `target`; `text` set to the trimmed name when it is not empty; and `launcher` set to the selected launcher id when the agent select is shown (no `launcher` otherwise). It SHALL show `建立中…` until the result arrives. On `ok: true` it SHALL close the form, show `已建立`, and select the session at `data.address` on that host. On failure or timeout it SHALL keep the form open and show the error code.

#### Scenario: Create in a one-host workspace

- **WHEN** the list is grouped by workspace, only host `macbook` is online, group `newssite` holds `t4c` and `t48` on `macbook` sorted as `t48`, `t4c`, and the owner presses "＋", types `review #303` and presses 建立
- **THEN** the form shows no host select and no 目錄 field, the page sends `{ "action": "create", "host": "macbook", "target": "t48", "text": "review #303" }`, shows `建立中…`, and after a result `{ ok: true, data: { address: "t5a" } }` selects `macbook` `t5a` and shows `已建立`

#### Scenario: Workspace on two hosts

- **WHEN** group `pts news site` holds a row on online `macbook` and a row on online `macmini`
- **THEN** the form shows a host select with `macbook` and `macmini`, shows no 目錄 field for either, and the command goes to the selected host with that host's row as `target`

#### Scenario: Create on a host without a row in the group

- **WHEN** hosts `macbook` and `macmini` are online, group `myAgent` holds only `t4w` on `macbook` with `cwd` `/Users/x/git/myAgent`, and the owner opens the form, picks `macmini` and presses 建立
- **THEN** the host select preselected `macbook`, picking `macmini` showed the 目錄 field with `/Users/x/git/myAgent`, and the page sends `{ "action": "create", "host": "macmini", "cwd": "/Users/x/git/myAgent" }`

#### Scenario: Prefill uses the Claude Code directory

- **WHEN** group `myAgent` holds only `t6r` on `macbook` with `cwd` `/Users/x/git/pts/newssite` and `dir` `/Users/x/git/sideproject/myAgent`, and the owner picks `macmini`
- **THEN** the 目錄 field shows `/Users/x/git/sideproject/myAgent`

#### Scenario: Edited directory is sent trimmed

- **WHEN** the owner picks `macmini` for group `myAgent` and changes 目錄 to `  /Users/y/src/myAgent ` before pressing 建立
- **THEN** the command carries `"cwd": "/Users/y/src/myAgent"`

#### Scenario: Empty directory blocks create

- **WHEN** the 目錄 field is shown and the owner clears it
- **THEN** 建立 is disabled

#### Scenario: Directory refused

- **WHEN** the result is `{ ok: false, error: "cwd_not_allowed" }`
- **THEN** the form stays open with the 目錄 value kept and shows `cwd_not_allowed`

#### Scenario: Choose Codex

- **WHEN** host `macbook`'s snapshot has `launchers` `[{ claude, "Claude Code" }, { codex, "Codex" }]` and `defaultLauncher` `claude`, the owner opens the form for group `newssite` (first row `t48`), picks `Codex` and presses 建立
- **THEN** the agent select showed `Claude Code` and `Codex` with `Claude Code` preselected, and the page sends `{ "action": "create", "host": "macbook", "target": "t48", "launcher": "codex" }`

#### Scenario: Host change rebuilds the agent select

- **WHEN** the form offers hosts `macbook` (launchers `claude`, `codex`, default `codex`) and `macmini` (launcher `claude` only), and the owner switches from `macbook` to `macmini`
- **THEN** the agent select disappears and the command sent carries no `launcher`

#### Scenario: Launcher refused

- **WHEN** the result is `{ ok: false, error: "launcher_not_allowed" }`
- **THEN** the form stays open and shows `launcher_not_allowed`

#### Scenario: Group whose hosts are all offline

- **WHEN** group `openab` holds rows only on `macmini`, `macmini` is offline and `macbook` is online
- **THEN** the `openab` header shows "＋", and the form offers only `macbook` with the 目錄 field prefilled from the first `openab` row's `cwd`

#### Scenario: No host online

- **WHEN** every host is offline
- **THEN** no workspace header shows "＋"

#### Scenario: Refused create

- **WHEN** the result is `{ ok: false, error: "session_limit" }`
- **THEN** the form stays open and shows `session_limit`
