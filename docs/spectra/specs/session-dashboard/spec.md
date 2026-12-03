# session-dashboard Specification

## Purpose

The session dashboard is the web page the owner opens on a phone or desktop to find any Claude Code session across host computers by its Herdr name, see which ones need input and why, and answer or prompt them without switching apps.

## Requirements

### Requirement: Sessions needing input are pinned on top

The dashboard SHALL show, above the host groups, a "Needs input" group containing every listed terminal whose `status` is in the `NEEDS_INPUT_STATUSES` set defined in `shared/protocol.ts`, each with its host, its label, and its `statusMsg` when present, and SHALL update the group when a `status` frame arrives without reloading the page.

#### Scenario: Session starts waiting

- **WHEN** a `status` frame from host `macmini` reports terminal `t6` with status `blocked` and statusMsg `approve Bash: git push`
- **THEN** `t6` appears in the "Needs input" group showing `macmini` and `approve Bash: git push` within one second of the frame's arrival

---
### Requirement: Act on a selected session

When the owner selects a terminal, the dashboard SHALL request `read` for that terminal's host and display the returned text, and SHALL offer exactly six key buttons — `↑` (`up`), `↓` (`down`), `Tab` (`tab`), `Enter` (`enter`), `Esc` (`esc`) and `End` (`end`) — plus a prompt box that sends `send` and an Interrupt button that sends `interrupt`, each carrying the terminal's `host`; it SHALL NOT offer buttons for `1` through `9`. After any input action it SHALL request `read` again.

#### Scenario: Answer an approval

- **WHEN** the owner selects session `t6` of host `macmini` showing an approval prompt and presses the `Enter` button
- **THEN** the page sends `{ "type": "cmd", "host": "macmini", "action": "key", "target": "t6", "key": "enter" }` and then refreshes the screen text

#### Scenario: Key buttons offered

- **WHEN** the owner selects any session
- **THEN** the panel shows key buttons for `up`, `down`, `tab`, `enter`, `esc` and `end`, and no button for any of `1` through `9`


<!-- @trace
source: dashboard-key-set
updated: 2026-12-03
code:
  - README.md
  - shared/protocol.ts
  - worker/public/style.css
  - worker/src/dashboard/model.ts
  - worker/public/index.html
tests:
  - worker/test/feedback.test.ts
  - agent/test/allowlist.test.ts
-->

---
### Requirement: Live screen while a session is open

While a session panel is open and the page is visible, the dashboard SHALL send `watch` for that session's `host` and `target` right after its first `read`, repeat `watch` every 10 seconds, and send `unwatch` when the panel closes, another session is selected, or the page becomes hidden (sending `watch` again when it becomes visible). It SHALL keep the latest `read` text as history and display the history lines above the visible screen followed by the live screen lines, where the live screen replaces the last `length` lines of the history. A `screen` frame with `full` SHALL replace the live lines; a frame with `changes` SHALL set each listed line and truncate or extend to `length`. A `changes` frame whose `seq` is not one more than the last applied `seq` SHALL be ignored and SHALL cause the page to send `unwatch` and then `watch` so the next frame is full.

#### Scenario: Apply changed lines

- **WHEN** the live lines are `a`, `b`, `c` after `seq` 1 and a frame `{ "seq": 2, "changes": [[1, "B"]], "length": 3 }` arrives
- **THEN** the live lines become `a`, `B`, `c`

#### Scenario: Screen gets shorter

- **WHEN** the live lines are `a`, `b`, `c` after `seq` 2 and a frame `{ "seq": 3, "changes": [], "length": 2 }` arrives
- **THEN** the live lines become `a`, `b`

#### Scenario: Missed frame forces a full refresh

- **WHEN** the last applied `seq` is 3 and a `changes` frame with `seq` 5 arrives
- **THEN** the frame is not applied and the page sends `unwatch` then `watch` for that session

#### Scenario: Hidden page stops watching

- **WHEN** the panel for `t4x` is open and the page becomes hidden
- **THEN** the page sends `unwatch` for `t4x` and sends no further `watch` until it is visible again

---
### Requirement: Every input action shows its outcome

For each `key`, `send`, or `interrupt` action, the dashboard SHALL show a feedback line in the session panel: `送出中…` while the command has no `result`, then `已送出 <label>` when the `result` has `ok: true`, where `<label>` is the key's button label (`↑`, `↓`, `Tab`, `Enter`, `Esc`, `End`), `prompt` for `send`, or `中斷` for `interrupt`. A failed or timed-out command SHALL show its error code instead, as in "Errors and offline state are visible". A newer action's feedback SHALL replace an older one, and a success line SHALL disappear after 3 seconds.

#### Scenario: Key press is acknowledged

- **WHEN** the owner presses the `↑` button on a selected session and the agent answers `{ "type": "result", "id": "k1", "ok": true, "data": {} }`
- **THEN** the panel shows `送出中…` until the result arrives, then `已送出 ↑`, which disappears after 3 seconds

#### Scenario: End key press is acknowledged

- **WHEN** the owner presses the `End` button and the result has `ok: true`
- **THEN** the panel shows `已送出 End`

#### Scenario: Prompt send is acknowledged

- **WHEN** the owner sends a prompt and the result has `ok: true`
- **THEN** the panel shows `已送出 prompt`

#### Scenario: Failed key press

- **WHEN** the owner presses `Enter` and the result is `{ "ok": false, "error": "target_not_allowed" }`
- **THEN** the panel shows `target_not_allowed` and no `已送出` line


<!-- @trace
source: dashboard-key-set
updated: 2026-12-03
code:
  - README.md
  - shared/protocol.ts
  - worker/public/style.css
  - worker/src/dashboard/model.ts
  - worker/public/index.html
tests:
  - worker/test/feedback.test.ts
  - agent/test/allowlist.test.ts
-->

---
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


<!-- @trace
source: dashboard-list-controls
updated: 2026-12-03
code:
  - worker/src/dashboard/model.ts
  - README.md
  - worker/package.json
  - worker/src/dashboard/main.ts
  - worker/public/index.html
  - worker/tsconfig.dashboard.json
  - worker/tsconfig.json
  - worker/vitest.config.ts
  - worker/public/style.css
tests:
  - worker/test/grouping.test.ts
  - worker/test/list-controls.test.ts
-->

---
### Requirement: Socket reconnect from the page

The dashboard SHALL reconnect its `/ws` WebSocket after a close with backoff starting at 1 second, doubling up to 30 seconds, and SHALL send the text `ping` every 30 seconds while connected.

#### Scenario: Network drop on phone

- **WHEN** the page's socket closes because the phone lost network
- **THEN** the page retries the connection and, once reconnected, renders the snapshots the hub sends on connect

##### Example: retry delays

- **GIVEN** the socket closed and every reconnect attempt fails
- **WHEN** the page retries five times
- **THEN** the waits before the attempts are 1 s, 2 s, 4 s, 8 s and 16 s, and every later wait is 30 s

---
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


<!-- @trace
source: dashboard-list-controls
updated: 2026-12-03
code:
  - worker/src/dashboard/model.ts
  - README.md
  - worker/package.json
  - worker/src/dashboard/main.ts
  - worker/public/index.html
  - worker/tsconfig.dashboard.json
  - worker/tsconfig.json
  - worker/vitest.config.ts
  - worker/public/style.css
tests:
  - worker/test/grouping.test.ts
  - worker/test/list-controls.test.ts
-->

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


<!-- @trace
source: dashboard-list-controls
updated: 2026-12-03
code:
  - worker/src/dashboard/model.ts
  - README.md
  - worker/package.json
  - worker/src/dashboard/main.ts
  - worker/public/index.html
  - worker/tsconfig.dashboard.json
  - worker/tsconfig.json
  - worker/vitest.config.ts
  - worker/public/style.css
tests:
  - worker/test/grouping.test.ts
  - worker/test/list-controls.test.ts
-->

---
### Requirement: Sort sessions within groups

The dashboard SHALL sort the rows inside each group by one of three orders chosen by the owner: name (label A→Z), status (blocked, working, idle, done, then any other status), or turn (the terminal's `turn` from high to low). The default order SHALL be name. Ties SHALL break by label, then host, then address.

#### Scenario: Sort by turn

- **WHEN** a group holds `t2d` (turn 84), `t48` (turn 27) and `t4c` (turn 95) and the owner sorts by turn
- **THEN** the rows appear as `t4c`, `t2d`, `t48`

#### Scenario: Sort by status

- **WHEN** a group holds `a` (done), `b` (working), `c` (idle) and `d` (blocked) and the owner sorts by status
- **THEN** the rows appear as `d`, `b`, `c`, `a`


<!-- @trace
source: dashboard-list-controls
updated: 2026-12-03
code:
  - worker/src/dashboard/model.ts
  - README.md
  - worker/package.json
  - worker/src/dashboard/main.ts
  - worker/public/index.html
  - worker/tsconfig.dashboard.json
  - worker/tsconfig.json
  - worker/vitest.config.ts
  - worker/public/style.css
tests:
  - worker/test/grouping.test.ts
  - worker/test/list-controls.test.ts
-->

---
### Requirement: List preferences remembered per browser

The dashboard SHALL store the grouping, sort, status filter, host filter, hide-idle choices and collapsed groups in the browser's `localStorage` under the key `csr.listPrefs` as JSON with `"v": 1`, SHALL restore them when the page loads, and SHALL NOT store the search text. A missing or invalid stored field SHALL fall back to its default (workspace grouping, name sort, no status or host filter, hide-idle off, no collapsed groups) without discarding the valid fields. Collapsed groups SHALL be stored as strings `<grouping>:<group key>`; entries that are not strings or do not start with `host:`, `workspace:` or `status:` followed by at least one character SHALL be dropped, and at most the first 200 entries SHALL be kept. Failure to read or write `localStorage` SHALL NOT break the page.

#### Scenario: Choice survives reload

- **WHEN** the owner groups by status, sorts by turn, types `news`, and reloads the page
- **THEN** the list is grouped by status and sorted by turn, and the search box is empty

##### Example: stored value parsing

| Stored text | Restored groupBy | Restored sortBy | Restored hideIdle | Restored collapsed |
| ----------- | ---------------- | --------------- | ----------------- | ------------------ |
| (absent) | workspace | name | false | (none) |
| `not json` | workspace | name | false | (none) |
| `{"v":1,"groupBy":"status","sortBy":"bogus","hideIdle":true}` | status | name | true | (none) |
| `{"v":1,"groupBy":"host","sortBy":"turn","statuses":["done",7],"hosts":["macmini"],"hideIdle":"yes"}` | host | turn | false | (none) |
| `{"v":1,"collapsed":["workspace:newssite",3,"bogus:x","host:","status:done"]}` | workspace | name | false | `workspace:newssite`, `status:done` |


<!-- @trace
source: dashboard-collapse-groups
updated: 2026-12-03
code:
  - shared/protocol.ts
  - agent/src/mouse.ts
  - agent/src/attach.ts
  - agent/src/watch.ts
  - agent/src/hc.ts
  - worker/src/hub.ts
tests:
  - agent/test/fixtures/hc-attach-framed.bin
  - agent/test/mouse.test.ts
  - agent/test/attach.test.ts
  - agent/test/watch.test.ts
  - worker/test/hub.test.ts
-->

---
### Requirement: Create a session from a workspace group

While the list is grouped by workspace, the dashboard SHALL show a "＋" button on each workspace group header that has at least one row on an online host, and SHALL NOT show it under host or status grouping. Pressing it SHALL open an inline form with an optional name field limited to 64 characters, a host select listing the online hosts that have a row in the group (A→Z) when there is more than one, and 建立 and 取消 buttons. 建立 SHALL send a `create` command to the chosen host with `target` set to the first row of that host in the group's current order and `text` set to the trimmed name when it is not empty, and SHALL show `建立中…` until the result arrives. On `ok: true` it SHALL close the form, show `已建立`, and select the session at `data.address` on that host. On failure or timeout it SHALL keep the form open and show the error code.

#### Scenario: Create in a one-host workspace

- **WHEN** the list is grouped by workspace, group `newssite` holds `t4c` and `t48` on online host `macbook` sorted as `t48`, `t4c`, and the owner presses "＋", types `review #303` and presses 建立
- **THEN** the page sends `{ "action": "create", "host": "macbook", "target": "t48", "text": "review #303" }`, shows `建立中…`, and after a result `{ ok: true, data: { address: "t5a" } }` selects `macbook` `t5a` and shows `已建立`

#### Scenario: Workspace on two hosts

- **WHEN** group `pts news site` holds a row on online `macbook` and a row on online `macmini`
- **THEN** the form shows a host select with `macbook` and `macmini`, and the command goes to the selected host with that host's row as `target`

#### Scenario: Offline host not offered

- **WHEN** group `openab` holds rows only on `macmini` and `macmini` is offline
- **THEN** the `openab` header shows no "＋"

#### Scenario: Refused create

- **WHEN** the result is `{ ok: false, error: "session_limit" }`
- **THEN** the form stays open and shows `session_limit`


<!-- @trace
source: workspace-new-session
updated: 2026-12-03
code:
  - agent/src/allowlist.ts
  - README.md
  - worker/public/index.html
  - worker/package.json
  - agent/src/agent.ts
  - agent/src/hc.ts
  - worker/public/style.css
  - worker/src/dashboard/model.ts
  - worker/tsconfig.dashboard.json
  - worker/vitest.config.ts
  - shared/protocol.ts
  - worker/src/dashboard/main.ts
  - worker/tsconfig.json
tests:
  - agent/test/hc.test.ts
  - agent/test/allowlist.test.ts
  - agent/test/connection.test.ts
  - worker/test/create.test.ts
-->

---
### Requirement: Close the selected session

The session panel SHALL offer a 關閉 button that changes to 再按一次關閉 on the first tap and sends `close` for the selected session's `host` and address only when tapped again within 3 seconds; otherwise it SHALL revert without sending. While the command has no result it SHALL show `關閉中…`. On `ok: true` it SHALL deselect the session, return to the list and show `已關閉 <label>` above the list for 3 seconds. On failure or timeout the panel SHALL stay open and show the error code. The button SHALL be disabled while the session's host is offline.

#### Scenario: Two taps close a session

- **WHEN** the owner selects `newssite / Claude Code` on `macbook` (`t4c`), taps 關閉, then taps 再按一次關閉 within 3 seconds, and the result is `{ ok: true }`
- **THEN** the page sent exactly one `{ "action": "close", "host": "macbook", "target": "t4c" }`, the panel is closed, and the list shows `已關閉 newssite / Claude Code`

#### Scenario: Single tap does nothing

- **WHEN** the owner taps 關閉 once and waits more than 3 seconds
- **THEN** no command is sent and the button reads 關閉 again

#### Scenario: Close refused

- **WHEN** the result is `{ ok: false, error: "target_not_allowed" }`
- **THEN** the panel stays open and shows `target_not_allowed`

<!-- @trace
source: workspace-new-session
updated: 2026-12-03
code:
  - agent/src/allowlist.ts
  - README.md
  - worker/public/index.html
  - worker/package.json
  - agent/src/agent.ts
  - agent/src/hc.ts
  - worker/public/style.css
  - worker/src/dashboard/model.ts
  - worker/tsconfig.dashboard.json
  - worker/vitest.config.ts
  - shared/protocol.ts
  - worker/src/dashboard/main.ts
  - worker/tsconfig.json
tests:
  - agent/test/hc.test.ts
  - agent/test/allowlist.test.ts
  - agent/test/connection.test.ts
  - worker/test/create.test.ts
-->

---
### Requirement: Collapse session groups

The dashboard SHALL let the owner collapse or expand each group of the session list by tapping its header, and SHALL offer 全部收合 and 全部展開 controls that collapse or expand every group of the current grouping. A collapsed group SHALL show only its header, with its title, its row count, and, when any of its rows has status `working` or `blocked`, those counts, in the form `· 5（2 working、1 blocked）`. A group's collapsed state SHALL be keyed by the current grouping and the group key, so the same name under another grouping is independent, and a group not collapsed before SHALL start expanded. While the search box contains text other than whitespace, every group SHALL be shown expanded, and the remembered state SHALL return when the search is cleared. The "需要輸入" group SHALL NOT be collapsible. Tapping the "＋" on a workspace header SHALL NOT toggle the group.

#### Scenario: Collapse one workspace

- **WHEN** the list is grouped by workspace, group `newssite` holds 5 sessions of which 2 are `working` and 1 is `blocked`, and the owner taps the `newssite` header
- **THEN** the `newssite` rows are hidden and its header reads `newssite · 5（2 working、1 blocked）`, while other groups stay expanded and the blocked session still appears in "需要輸入"

#### Scenario: Same name in another grouping

- **WHEN** the owner has collapsed a workspace group named `macbook` (stored as `workspace:macbook`) and switches to host grouping
- **THEN** the host group `macbook` is expanded

#### Scenario: Search expands everything

- **WHEN** group `newssite` is collapsed and the owner types `303` in the search box
- **THEN** the `newssite` group is shown expanded with its matching row, and after the search box is cleared it is collapsed again

#### Scenario: Collapse all and expand all

- **WHEN** the list is grouped by workspace with groups `myAgent`, `newssite` and `openab`, and the owner presses 全部收合
- **THEN** all three groups are collapsed; after 全部展開 all three are expanded, and collapsed entries of other groupings are kept

<!-- @trace
source: dashboard-collapse-groups
updated: 2026-12-03
code:
  - shared/protocol.ts
  - agent/src/mouse.ts
  - agent/src/attach.ts
  - agent/src/watch.ts
  - agent/src/hc.ts
  - worker/src/hub.ts
tests:
  - agent/test/fixtures/hc-attach-framed.bin
  - agent/test/mouse.test.ts
  - agent/test/attach.test.ts
  - agent/test/watch.test.ts
  - worker/test/hub.test.ts
-->