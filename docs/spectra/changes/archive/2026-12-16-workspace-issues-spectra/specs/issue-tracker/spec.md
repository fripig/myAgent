## ADDED Requirements

### Requirement: Workspace buttons in the top bar

The top bar SHALL hold a `#ws-tools` group with an `Issues` button and a `Spectra` button, and the session panel SHALL NOT offer either button.

**When the group is shown, and for which workspace:**
- On a workspace page (`/?space=<W>`) the group SHALL always be shown, for workspace `W`.
- On the main page it SHALL be shown only while a selected session's row exists, for that row's workspace (`workspaceOf`). Otherwise it SHALL be hidden.

**Which session the buttons query.** The pure function `workspaceSource(model, workspace, selected)` in the dashboard model picks it:
- the selected session, when it exists, belongs to the workspace and its host is online;
- otherwise, on the first online host in A→Z order that has a listed session in the workspace, that host's session with the smallest address (string order);
- otherwise nothing.

**When nothing qualifies,** both buttons SHALL be disabled with the title `這個 workspace 沒有在線的 session`.

#### Scenario: Hidden on the main page without a selection

- **WHEN** the main page shows sessions and no session is selected
- **THEN** `#ws-tools` is hidden, and the session panel has no `Issues` or `Spectra` button

#### Scenario: Selected session is the source

- **WHEN** `myAgent / Claude Code` (`t4w`) on online `macbook` is selected
- **THEN** `#ws-tools` is shown and `workspaceSource` returns `{ host: "macbook", address: "t4w" }` for workspace `myAgent`

#### Scenario: Offline selected host falls back

- **WHEN** the selected session `t4w` in workspace `myAgent` is on offline `macbook`, and online `macbook2` has `myAgent` sessions `t9` and `t12`
- **THEN** `workspaceSource` returns `{ host: "macbook2", address: "t12" }` (`"t12" < "t9"` in string order)

#### Scenario: Workspace page without a selection

- **WHEN** the page is `/?space=acme-web`, nothing is selected, and online hosts `buildbox` and `studio` both have `acme-web` sessions
- **THEN** `#ws-tools` is shown and the buttons use `buildbox`'s smallest-address `acme-web` session

#### Scenario: No online session

- **WHEN** every host with a session in the workspace is offline
- **THEN** `workspaceSource` returns null and both buttons are disabled

## MODIFIED Requirements

### Requirement: Open the issue view from a session

Pressing the top bar `Issues` button SHALL do four things:
- resolve `workspaceSource` once;
- close the Spectra view if it is open;
- open the issue view for that host and session on its `指派給我` tab;
- send `{ "action": "issues", "host": <host>, "target": <address> }`.

The view SHALL keep that host and target while it stays open.

**Tabs.** The view SHALL show two tabs, `指派給我` and `全部 open`, in a tab list labelled `Issue 範圍`, the shown tab marked selected. Opening `全部 open` for the first time in the view SHALL send the same command with `"scope": "all"`. Each tab SHALL keep its own loaded result while the view stays open, and switching tabs SHALL show the kept result without sending again. 重新整理 SHALL send `issues` again for the shown tab only, for the same host and target.

**Loading and errors.** While a tab's request is pending, the view SHALL show `讀取中…` until the result arrives or `LIMITS.issuesResultTimeoutMs` (40000 ms) passes. On `ok: true` the header SHALL show:
- `GitHub · <root basename>` or `GitLab · <root basename>`;
- a meta line `<host> · 更新於 HH:MM:SS` (24-hour, local time of the shown tab's result).

On failure or timeout it SHALL show `<error>: <detail>` (or `<error>` without detail).

**Older replies and empty lists.**
- A reply without `scope` SHALL count as `"mine"`, and an issue without `labels` as having none.
- When the `全部 open` tab gets a reply whose `scope` is not `"all"`, the view SHALL show `這台主機的 agent 版本太舊，不支援「全部 open」。` and no issues for that tab.
- With zero issues and no filter it SHALL show `沒有指派給你的 open issue。` on `指派給我` and `沒有 open issue。` on `全部 open`.

**Going back.** A ← button SHALL close the view. It returns to the session panel when a session is selected, and to the list otherwise.

#### Scenario: View opened

- **WHEN** the owner selects `myAgent / Claude Code` (`t4w`) on online `macbook` and presses the top bar `Issues`, and the result is `{ ok: true, data: { root: "/Users/x/git/myAgent", provider: "github", scope: "mine", board, issues: [...] } }`
- **THEN** the page sent `{ "type": "cmd", "host": "macbook", "action": "issues", "target": "t4w" }`, the `指派給我` tab is selected, the view header reads `GitHub · myAgent` and its meta line starts with `macbook`

#### Scenario: All open tab

- **WHEN** the view is open on `指派給我` and the owner selects `全部 open`
- **THEN** the page sends `{ "type": "cmd", "host": "macbook", "action": "issues", "target": "t4w", "scope": "all" }` and shows that result; selecting `指派給我` again shows its earlier list without sending a command

#### Scenario: Old agent asked for all

- **WHEN** the owner selects `全部 open` and the result is `{ ok: true, data: { root, provider: "github", board, issues: [...] } }` with no `scope`
- **THEN** the view shows `這台主機的 agent 版本太舊，不支援「全部 open」。` and lists no issues on that tab; the `指派給我` tab still shows its list

#### Scenario: CLI failure shown

- **WHEN** the result is `{ ok: false, error: "issues_failed", detail: "not a git repository" }`
- **THEN** the view shows `issues_failed: not a git repository`

#### Scenario: Slow listing still accepted

- **WHEN** the result arrives 20 seconds after the command was sent
- **THEN** the view shows the issues and no timeout

#### Scenario: Back without a selection

- **WHEN** the issue view was opened on `/?space=acme-web` with no session selected and the owner presses ←
- **THEN** the view closes and the session list is shown
