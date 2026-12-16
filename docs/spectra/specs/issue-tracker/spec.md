# issue-tracker Specification

## Purpose

Show the owner's open assigned GitHub or GitLab issues for a session's repository in the dashboard, grouped by the repository's board statuses, link each issue to the sessions that mention it, and start a new Claude Code session for an issue. It brings the `gl-issues` Claude Code mod's panel to the phone dashboard.

## Requirements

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

---
### Requirement: Issues grouped by board status

The issue view SHALL show one group per board status in board order, followed by `（無狀態）`, omitting groups with no issues, each issue list sorted by ascending `id`. Each group header SHALL read `<status>（<count>）`, coloured with the board colour of that status when the colour matches `^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$`. The `done` status group SHALL be dimmed and collapsed when the view first renders and all other groups expanded; tapping a header SHALL toggle its group, and the state SHALL persist across 重新整理 for the same view.

#### Scenario: Done collapsed on open

- **WHEN** the board is `進行中, 討論中, 已完成` and the issues are #15 `進行中`, #12 `進行中`, #20 `已完成`, #7 `（無狀態）`
- **THEN** the groups are `進行中（2）` listing #12 then #15, `已完成（1）` collapsed, and `（無狀態）（1）`; no `討論中` group is shown

##### Example: grouping

| board | issues (id:status) | groups shown (in order) |
| ----- | ------------------ | ----------------------- |
| `進行中, 討論中, 已完成` | `15:進行中, 12:進行中, 20:已完成, 7:（無狀態）` | `進行中（2）[12,15]`, `已完成（1）[20] collapsed`, `（無狀態）（1）[7]` |
| default eight | (none) | (none), empty message |

---
### Requirement: Issue rows link to the issue and its sessions

Each issue row SHALL show `#<id>` as a link to its `url` opening in a new tab with `rel="noopener"` (plain text when `url` is empty), the title, and a ▶ button. Below it, the row SHALL list each session on the view's host whose `cwd` equals `root` or starts with `root + "/"` and whose `name`, `where` or `cwd` mentions the issue number, as `↪ <label> · <status>`; tapping one SHALL select that session. A mention SHALL be a 1–5 digit number followed by a word boundary and preceded by `/issues/`, `/work_items/`, `gl-`, `#`, or, case-insensitively, `issue`, `work item` or `票` with an optional space and optional `#`. All issue strings SHALL be rendered as text, never as HTML.

#### Scenario: Session mentions the issue

- **WHEN** the view's root is `/Users/x/git/myAgent` on `macbook`, and `macbook` has `t5a` named `#12 新增登入頁` with cwd `/Users/x/git/myAgent`
- **THEN** issue #12 shows `↪ #12 新增登入頁 · <t5a status>`, and tapping it selects `macbook` `t5a`

#### Scenario: Title with markup

- **WHEN** an issue title is `<img src=x onerror=alert(1)>`
- **THEN** the row shows that literal text and no image element is created

##### Example: session matching

| root | session (host, cwd, name, where) | issue | Listed |
| ---- | -------------------------------- | ----- | ------ |
| `/a/myAgent` | macbook, `/a/myAgent/.claude/worktrees/gl-12-login`, —, — | 12 | yes |
| `/a/myAgent` | macbook, `/a/myAgent`, `review issue #12`, — | 12 | yes |
| `/a/myAgent` | macbook, `/a/myAgent`, —, `myAgent / 票 12` | 12 | yes |
| `/a/myAgent` | macbook, `/a/myAgent`, `#123 x`, — | 12 | no |
| `/a/myAgent` | macbook, `/a/myAgentX`, `#12`, — | 12 | no |
| `/a/myAgent` | macmini, `/a/myAgent`, `#12`, — | 12 | no |

---
### Requirement: Start a session for an issue

When more than one host is online, the issue view SHALL show a host select listing every online host (A→Z) with the view's host preselected; when the view's host is offline it SHALL preselect the first listed host. When the chosen host is not the view's host, the view SHALL show a 目錄 field (also when the host select is not shown) prefilled, each time it becomes shown, with the loaded issue list's `root` (or, when it was shown before the list loaded, with that `root` once the list arrives while the field is still empty), and every ▶ SHALL be disabled while that field is empty after trimming or no issue list is loaded. Pressing ▶ on an issue SHALL send `create` to the chosen host with `text` set to `#<id> <title>` (when longer than 64 characters, its first 63 characters followed by `…`) and `issue` set to the id, and with `target` set to the session the view was opened from when the chosen host is the view's host, otherwise `cwd` set to the trimmed 目錄 value and no `target`. It SHALL show `建立中…` and disable every ▶ in the view until the result arrives. On `ok: true` it SHALL select the session at `data.address` on the chosen host. On failure or timeout it SHALL keep the view open and show the error code. ▶ SHALL be disabled while the chosen host is offline or no host is online.

#### Scenario: Start for an issue

- **WHEN** the view was opened from `macbook` `t4w`, `macbook` is the only online host, the owner presses ▶ on #12 `新增登入頁`, and the result is `{ ok: true, data: { address: "t5b" } }`
- **THEN** the view showed no host select, and the page sent `{ "action": "create", "host": "macbook", "target": "t4w", "text": "#12 新增登入頁", "issue": 12 }` and selects `macbook` `t5b`

#### Scenario: Start for an issue on another host

- **WHEN** the view was opened from `macbook` `t4w`, its issue list has `root` `/Users/x/git/myAgent`, `macmini` is also online, the owner picks `macmini` and presses ▶ on #12 `新增登入頁`, and the result is `{ ok: true, data: { address: "t9a" } }`
- **THEN** the 目錄 field showed `/Users/x/git/myAgent`, the page sent `{ "action": "create", "host": "macmini", "cwd": "/Users/x/git/myAgent", "text": "#12 新增登入頁", "issue": 12 }` and selects `macmini` `t9a`

#### Scenario: Directory shown with only another host online

- **WHEN** the view was opened from `macbook` `t4w`, `macbook` goes offline and `macmini` is the only online host
- **THEN** the view shows no host select, shows the 目錄 field with the issue list's `root`, and ▶ sends `cwd` from that field to `macmini`

#### Scenario: Directory filled once the list loads

- **WHEN** the owner picks `macmini` before the `issues` result arrives, and the result then arrives with `root` `/Users/x/git/myAgent` while the 目錄 field is still empty
- **THEN** the 目錄 field shows `/Users/x/git/myAgent`; text the owner typed before the result arrived is kept instead

#### Scenario: Back to the view's host hides the directory

- **WHEN** the owner picks `macmini` and then `macbook` again
- **THEN** the 目錄 field is hidden and ▶ sends `target` `t4w`

#### Scenario: Start refused

- **WHEN** the result is `{ ok: false, error: "session_limit" }`
- **THEN** the view stays open, shows `session_limit`, and ▶ buttons are enabled again

##### Example: session name

| id | title | text sent |
| -- | ----- | --------- |
| 12 | `新增登入頁` | `#12 新增登入頁` |
| 7 | 70 × `a` | `#7 ` + 60 × `a` + `…` (64 characters) |

<!-- @trace
source: create-on-any-host
updated: 2026-12-10
code:
  - agent/src/allowlist.ts
  - worker/src/hub.ts
  - agent/src/terminals.ts
  - agent/src/agent.ts
  - demo/check.mjs
  - worker/src/dashboard/model.ts
  - agent/src/main.ts
  - demo/mock-agent.mjs
  - shared/protocol.ts
  - worker/public/style.css
  - worker/src/dashboard/issues.ts
  - worker/public/index.html
  - worker/src/dashboard/main.ts
tests:
  - worker/test/hub.test.ts
  - worker/test/create.test.ts
  - agent/test/allowlist.test.ts
  - agent/test/connection.test.ts
  - worker/test/issues.test.ts
-->

---
### Requirement: Filter issues by keyword and label

The issue view SHALL show a keyword field (`篩選 issue`) and a row of label chips, both applying to the shown tab before grouping, so group counts show the issues that pass. The keyword, trimmed and compared case-insensitively, SHALL match an issue whose title contains it or whose `#<id>` contains it; an empty keyword matches every issue. The chips SHALL list each distinct label of the shown tab's issues that is not one of the board's statuses, A→Z, as `<label> <count>`; pressing a chip SHALL toggle its selection (`aria-pressed`). With one or more labels selected, an issue SHALL pass only when it carries at least one selected label. A selected label absent from the shown tab SHALL stay listed with count 0 until it is unselected. Keyword and selected labels SHALL be kept when switching tabs and on 重新整理, and cleared when the view is closed. When filters are active and no issue passes, the view SHALL show `沒有符合篩選的 issue。`. Labels SHALL be rendered as text, never as HTML.

#### Scenario: Keyword narrows the list

- **WHEN** the shown issues are #12 `新增登入頁`, #120 `登出`, #7 `Fix Login bug` and the owner types `login`
- **THEN** only #7 is listed

#### Scenario: Label chip filters

- **WHEN** the board is `進行中, 已完成`, the issues are #1 labels `bug, 進行中`, #2 labels `ui`, #3 labels `bug, ui`, and the owner presses the `bug` chip
- **THEN** the chips read `bug 2`, `ui 2`, and #1 and #3 are listed

#### Scenario: Nothing passes

- **WHEN** the keyword is `zzz` and no issue title or number contains it
- **THEN** the view shows `沒有符合篩選的 issue。`

##### Example: keyword matching

| keyword | issue | passes |
| ------- | ----- | ------ |
| `` (empty) | any | yes |
| `#12` | #12 `x` | yes |
| `#12` | #120 `x` | yes |
| `12` | #7 `v12 release` | yes |
| `Login` | #7 `fix login` | yes |
| `#12` | #7 `see #12` | yes |
| `abc` | #7 `xyz` | no |

##### Example: label selection

| selected | issue labels | passes |
| -------- | ------------ | ------ |
| (none) | `[]` | yes |
| `bug` | `[bug, ui]` | yes |
| `bug, ui` | `[ui]` | yes |
| `bug` | `[ui]` | no |
| `bug` | `[]` | no |

---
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
