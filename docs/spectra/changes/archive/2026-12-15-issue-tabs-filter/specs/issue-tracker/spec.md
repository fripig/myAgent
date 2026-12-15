## MODIFIED Requirements

### Requirement: Open the issue view from a session

The session panel SHALL offer an `Issues` button, disabled while the session's host is offline. Pressing it SHALL open the issue view for the selected session on its `指派給我` tab and send `{ "action": "issues", "host": <host>, "target": <address> }`. The view SHALL show two tabs, `指派給我` and `全部 open`, in a tab list labelled `Issue 範圍`, the shown tab marked selected. Opening `全部 open` for the first time in the view SHALL send the same command with `"scope": "all"`; each tab SHALL keep its own loaded result while the view stays open, switching tabs SHALL show the kept result without sending again, and 重新整理 SHALL send `issues` again for the shown tab only, for the same host and target. While a tab's request is pending the view SHALL show `讀取中…` until the result arrives or `LIMITS.issuesResultTimeoutMs` (40000 ms) passes. On `ok: true` the header SHALL show `GitHub · <root basename>` or `GitLab · <root basename>` and `更新於 HH:MM:SS` (24-hour, local time of the shown tab's result). On failure or timeout it SHALL show `<error>: <detail>` (or `<error>` without detail). A reply without `scope` SHALL count as `"mine"` and an issue without `labels` as having none; when the `全部 open` tab gets a reply whose `scope` is not `"all"`, the view SHALL show `這台主機的 agent 版本太舊，不支援「全部 open」。` and no issues for that tab. With zero issues and no filter it SHALL show `沒有指派給你的 open issue。` on `指派給我` and `沒有 open issue。` on `全部 open`. A ← button SHALL return to the session panel.

#### Scenario: View opened

- **WHEN** the owner selects `myAgent / Claude Code` (`t4w`) on online `macbook` and presses `Issues`, and the result is `{ ok: true, data: { root: "/Users/x/git/myAgent", provider: "github", scope: "mine", board, issues: [...] } }`
- **THEN** the page sent `{ "type": "cmd", "host": "macbook", "action": "issues", "target": "t4w" }`, the `指派給我` tab is selected and the view header reads `GitHub · myAgent`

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

## ADDED Requirements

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
