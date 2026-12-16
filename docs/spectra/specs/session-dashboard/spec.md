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

When the owner selects a terminal, the dashboard SHALL show that terminal's live screen as described in "Live screen while a session is open", and SHALL offer exactly six key buttons — `↑` (`up`), `↓` (`down`), `Tab` (`tab`), `Enter` (`enter`), `Esc` (`esc`) and `End` (`end`) — plus a prompt box that sends `send` and an Interrupt button that sends `interrupt`, each carrying the terminal's `host`; it SHALL NOT offer buttons for `1` through `9`. It SHALL NOT request `read` after an input action, because the live screen shows the result.

#### Scenario: Answer an approval

- **WHEN** the owner selects session `t6` of host `macmini` showing an approval prompt and presses the `Enter` button
- **THEN** the page sends `{ "type": "cmd", "host": "macmini", "action": "key", "target": "t6", "key": "enter" }` and sends no `read`

#### Scenario: Key buttons offered

- **WHEN** the owner selects any session
- **THEN** the panel shows key buttons for `up`, `down`, `tab`, `enter`, `esc` and `end`, and no button for any of `1` through `9`


<!-- @trace
source: term-xterm-stream
updated: 2026-12-03
code:
  - agent/src/attach.ts
  - worker/public/style.css
  - agent/src/watch.ts
  - agent/src/hc.ts
  - worker/public/index.html
  - agent/src/allowlist.ts
  - agent/src/main.ts
  - agent/src/mouse.ts
  - worker/src/dashboard/css.d.ts
  - worker/src/dashboard/screen.ts
  - worker/src/dashboard/main.ts
  - agent/src/agent.ts
  - worker/src/dashboard/model.ts
  - README.md
  - shared/protocol.ts
  - worker/src/hub.ts
  - worker/package.json
tests:
  - agent/test/attach.test.ts
  - agent/test/connection.test.ts
  - agent/test/hc.test.ts
  - agent/test/mouse.test.ts
  - worker/test/hub.test.ts
  - agent/test/fixtures/hc-attach-framed.bin
  - agent/test/watch.test.ts
  - agent/test/allowlist.test.ts
  - worker/test/screen.test.ts
-->

---
### Requirement: Live screen while a session is open

While a session panel is open and the page is visible, the dashboard SHALL send `watch` for that session's `host` and `target` when the session is selected, repeat `watch` every 10 seconds, and send `unwatch` when the panel closes, another session is selected, or the page becomes hidden (sending `watch` again when it becomes visible). It SHALL render the screen with a terminal emulator (xterm.js) that keeps at least 1000 lines of scrollback and does not accept keyboard input. For each `term` frame of the watched session it SHALL: when the frame has `"reset": true`, clear the emulator and its scrollback and accept the frame regardless of `seq`; otherwise apply the frame only when its `seq` is one more than the last applied `seq`; resize the emulator to the frame's `cols` and `rows` when they differ from its current size; then write the base64-decoded `data` to the emulator. A frame without `reset` whose `seq` is not one more than the last applied `seq` SHALL be ignored and SHALL cause the page to send `unwatch` and then `watch` so the next frame resets the screen. The emulator SHALL always use the terminal's own `cols` and `rows`, with its font size set as described in "Screen font size control"; the page SHALL NOT ask the agent to resize the terminal. When the emulator is taller than the space the panel gives it, the screen area SHALL scroll vertically. After a reset frame is written the screen area SHALL be at its followed position, and after every later frame is written it SHALL be moved to the followed position again while the owner is following the screen. Following SHALL start with every reset frame, SHALL end when the owner scrolls the screen area so that it is neither at the followed position nor at its bottom, and SHALL resume when the owner scrolls back to the followed position or to the bottom. The followed position SHALL be computed from the emulator's visible screen rows (not its scrollback) with trailing spaces removed, a row being blank when nothing remains, and from the number of whole rows the screen area shows: when the screen has a run of at least 4 consecutive blank rows with a non-blank row above it, the anchor row SHALL be the last non-blank row above the lowest such run, where the run below the last non-blank row (blank rows to the end of the screen) counts as a run; when an anchor row exists and it would be out of view with the screen area scrolled to the bottom, the followed position SHALL be the one that shows the anchor row as the last whole row in view; in every other case the followed position SHALL be the bottom. A vertical swipe on the screen while mouse reporting is off SHALL first scroll the screen area and only the remainder beyond its top or bottom edge SHALL scroll the emulator's scrollback. The refresh button SHALL send `unwatch` and then `watch` for the selected session.

#### Scenario: Reset frame starts the screen

- **WHEN** the panel for `t4x` is open and a frame `{ "seq": 1, "reset": true, "cols": 154, "rows": 41, "data": <base64> }` arrives
- **THEN** the emulator is cleared, sized to 154 columns by 41 rows, and shows the decoded data

#### Scenario: Frames in order are written

- **WHEN** the last applied `seq` is 3 and a frame with `seq` 4 and the same size arrives
- **THEN** its decoded data is written to the emulator without clearing it

#### Scenario: Missed frame forces a reset

- **WHEN** the last applied `seq` is 3 and a frame without `reset` with `seq` 5 arrives
- **THEN** the frame is not applied and the page sends `unwatch` then `watch` for that session

#### Scenario: Size change follows the terminal

- **WHEN** a frame with `"cols": 120, "rows": 40` arrives while the emulator is 154 by 41
- **THEN** the emulator becomes 120 by 40 before the frame's data is written

#### Scenario: Tall screen stays reachable

- **WHEN** a session of 120 rows whose conversation fills the screen is shown in a panel that has room for 40 rows
- **THEN** the screen area scrolls vertically, starts scrolled to the bottom, and its last row can be seen

##### Example: swipe split between the screen area and the scrollback

| Swipe (px, positive = towards newer) | Screen area scrollTop / max | Screen area moves | Scrollback gets |
| --- | --- | --- | --- |
| 100 | 0 / 500 | 100 | 0 |
| 100 | 450 / 500 | 50 | 50 |
| -100 | 30 / 500 | -30 | -70 |
| -100 | 0 / 0 | 0 | -100 |

#### Scenario: Short conversation in a tall screen stays in view

- **WHEN** the reset frame of a 200×120 session shows its conversation in rows 2–51, blank rows 52–115 and the input box in rows 116–120, in a panel that has room for 40 rows
- **THEN** the screen area shows rows 12–51, so the last conversation row is the last row in view, and the owner can scroll down to reach the input box

##### Example: followed position (rows are 1-based; "top row" is the first row in view)

| Screen rows | Rows in view | Non-blank rows | Followed position | Notes |
| --- | --- | --- | --- | --- |
| 120 | 40 | 2–51, 116–120 | top row 12 | anchor 51 is out of view at the bottom |
| 120 | 80 | 2–51, 116–120 | bottom | anchor 51 is in view at the bottom (rows 41–120) |
| 120 | 40 | every row except single blank rows between paragraphs | bottom | no run of 4 blank rows |
| 120 | 40 | 2–60, 64–120 | bottom | the blank run 61–63 is only 3 rows |
| 120 | 40 | 116–120 | bottom | no non-blank row above the blank run |
| 120 | 40 | 2–30, 35–51, 116–120 | top row 12 | the lowest run (52–115) decides; anchor is 51 |
| 41 | 50 | 2–10, 39–41 | bottom | the whole screen fits |
| 120 | 40 | 1–16 | top row 1 | the trailing run 17–120 counts; anchor 16 (a freshly created session) |
| 120 | 40 | 1–60 | top row 21 | the trailing run 61–120 counts; anchor 60 |
| 120 | 40 | 1–117 | bottom | the trailing run 118–120 is only 3 rows |

#### Scenario: Freshly created session in a tall screen stays in view

- **WHEN** the reset frame of a session of 120 rows shows content only in rows 1–16 and blank rows 17–120, in a panel that has room for 40 rows
- **THEN** the screen area shows rows 1–40, so rows 1–16 are in view

#### Scenario: Following new output

- **WHEN** the screen area is at its followed position and a frame adds conversation rows so that the anchor row moves from 51 to 60
- **THEN** the screen area moves so that row 60 is the last row in view

#### Scenario: Owner scrolled away

- **WHEN** the owner has scrolled the screen area up away from the followed position and the bottom, and a frame arrives
- **THEN** the screen area stays where the owner left it

#### Scenario: Hidden page stops watching

- **WHEN** the panel for `t4x` is open and the page becomes hidden
- **THEN** the page sends `unwatch` for `t4x` and sends no further `watch` until it is visible again

---
### Requirement: Every input action shows its outcome

For each `key`, `send`, or `interrupt` action, the dashboard SHALL show a feedback line in the session panel: `送出中…` while the command has no `result`, then `已送出 <label>` when the `result` has `ok: true`, where `<label>` is the key's button label (`↑`, `↓`, `Tab`, `Enter`, `Esc`, `End`), `prompt` for `send`, `中斷` for `interrupt`, or, for an answer from the answer card, the option's button label cut to its first 30 characters followed by `…` when it is longer; an unnumbered answer SHALL show `送出中…` until its last command's `result` and its label only after that `enter` succeeds. A failed or timed-out command SHALL show its error code instead, as in "Errors and offline state are visible". A newer action's feedback SHALL replace an older one, and a success line SHALL disappear after 3 seconds.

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

#### Scenario: Answer is acknowledged

- **WHEN** the owner taps `4. No` on the answer card and the result has `ok: true`
- **THEN** the panel shows `已送出 4. No`

##### Example: long option label

- **GIVEN** the option label `2. Yes, and always allow access to /tmp/csr-test from this project`
- **WHEN** its `key` result has `ok: true`
- **THEN** the panel shows `已送出 2. Yes, and always allow acces…`


<!-- @trace
source: dashboard-answer-card
updated: 2026-12-03
code:
  - worker/vitest.config.ts
  - worker/src/dashboard/main.ts
  - worker/package.json
  - worker/public/style.css
  - worker/src/dashboard/model.ts
  - worker/src/dashboard/screen.ts
  - worker/public/index.html
  - worker/tsconfig.json
  - agent/src/watch.ts
tests:
  - agent/test/connection.test.ts
  - worker/test/fixtures/answer-permission.txt
  - worker/test/feedback.test.ts
  - worker/test/fixtures/answer-trust.txt
  - worker/test/answer.test.ts
  - worker/test/fixtures/answer-multiselect.txt
  - agent/test/watch.test.ts
  - worker/test/screen.test.ts
  - worker/test/fixtures/answer-question.txt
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

---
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

The dashboard SHALL store the grouping, sort, status filter, host filter, hide-idle choices and collapsed groups in the browser's `localStorage` as JSON with `"v": 1`, under the key `csr.listPrefs` on the main page and under `csr.listPrefs.space:<space>` (the space name as shown, not encoded) on the page of a space, SHALL restore them from the same key when the page loads, SHALL NOT read or write another page's key, and SHALL NOT store the search text. A missing or invalid stored field SHALL fall back to its default (workspace grouping on the main page and host grouping on a space page, name sort, no status or host filter, hide-idle off, no collapsed groups) without discarding the valid fields. Collapsed groups SHALL be stored as strings `<grouping>:<group key>`; entries that are not strings or do not start with `host:`, `workspace:` or `status:` followed by at least one character SHALL be dropped, and at most the first 200 entries SHALL be kept. Failure to read or write `localStorage` SHALL NOT break the page.

#### Scenario: Choice survives reload

- **WHEN** the owner groups by status, sorts by turn, types `news`, and reloads the page
- **THEN** the list is grouped by status and sorted by turn, and the search box is empty

#### Scenario: Space page keeps its own choices

- **WHEN** the main page is grouped by workspace, and on `/?space=myAgent` the owner groups by status and reloads both pages
- **THEN** the space page is grouped by status, the main page is still grouped by workspace, and `localStorage` holds both `csr.listPrefs` and `csr.listPrefs.space:myAgent`

##### Example: stored value parsing

| Stored text | Restored groupBy | Restored sortBy | Restored hideIdle | Restored collapsed |
| ----------- | ---------------- | --------------- | ----------------- | ------------------ |
| (absent) | workspace | name | false | (none) |
| `not json` | workspace | name | false | (none) |
| `{"v":1,"groupBy":"status","sortBy":"bogus","hideIdle":true}` | status | name | true | (none) |
| `{"v":1,"groupBy":"host","sortBy":"turn","statuses":["done",7],"hosts":["macmini"],"hideIdle":"yes"}` | host | turn | false | (none) |
| `{"v":1,"collapsed":["workspace:newssite",3,"bogus:x","host:","status:done"]}` | workspace | name | false | `workspace:newssite`, `status:done` |

##### Example: space page defaults

| Page | Key | Stored text | Restored groupBy |
| --- | --- | --- | --- |
| main | `csr.listPrefs` | (absent) | workspace |
| space `myAgent` | `csr.listPrefs.space:myAgent` | (absent) | host |
| space `myAgent` | `csr.listPrefs.space:myAgent` | `not json` | host |
| space `myAgent` | `csr.listPrefs.space:myAgent` | `{"v":1,"groupBy":"status"}` | status |
| space `pts news site` | `csr.listPrefs.space:pts news site` | (absent) | host |


<!-- @trace
source: space-page
updated: 2026-12-14
code:
  - worker/tsconfig.json
  - worker/package.json
  - worker/src/dashboard/model.ts
  - worker/src/dashboard/main.ts
  - worker/tsconfig.dashboard.json
  - worker/public/index.html
  - demo/check.mjs
  - worker/public/style.css
  - worker/vitest.config.ts
tests:
  - worker/test/space.test.ts
-->

---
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

---
### Requirement: Reading view

The session panel SHALL offer a `閱讀` toggle, off when the page loads. While it is on, the page SHALL hide the emulator and show the emulator's scrollback and screen as text that wraps at the panel width: a line that the emulator marks as a continuation of the previous line SHALL be joined to that line, trailing spaces of every line and empty lines at the end SHALL be removed, and each character's foreground colour, background colour, bold, italic and underline SHALL be kept. Palette colours 16–255 SHALL map to the xterm 256-colour values (6×6×6 cube with levels 0, 95, 135, 175, 215, 255; greys 8 + 10·n) and true colours to their `#rrggbb` value. The text SHALL use the size from "Screen font size control", 12 px in automatic mode, and SHALL be updated as `term` frames arrive. While the reading view is on, no `mouse` command SHALL be sent.

#### Scenario: Continuation lines are joined

- **WHEN** the emulator holds the line `abc` followed by a continuation line `def  ` and then two empty lines
- **THEN** the reading view shows the single line `abcdef` and nothing after it

##### Example: lines to reading text

| Emulator lines (continuation marked +) | Reading view |
| --- | --- |
| `abc`, +`def  `, ``, `` | `abcdef` |
| `a  `, `b` | `a`, `b` |
| `x`, +``, `y` | `x`, `y` |

#### Scenario: Colours are kept

- **WHEN** a character has palette foreground 196 and true-colour background `#123456`
- **THEN** the reading view shows it with colour `#ff0000` on `#123456`

##### Example: palette colours

| Palette index | Colour |
| --- | --- |
| 196 | `#ff0000` |
| 16 | `#000000` |
| 231 | `#ffffff` |
| 244 | `#808080` |

#### Scenario: Switching sessions clears the reading view

- **WHEN** the reading view is on for session `t4x` and the owner selects session `t5a`
- **THEN** the reading view shows no text from `t4x`, and shows `t5a`'s text once its first frame arrives

#### Scenario: No mouse in the reading view

- **WHEN** the reading view is on and the program has enabled mouse reporting
- **THEN** clicking or swiping in the panel sends no `mouse` command


<!-- @trace
source: term-xterm-stream
updated: 2026-12-03
code:
  - agent/src/attach.ts
  - worker/public/style.css
  - agent/src/watch.ts
  - agent/src/hc.ts
  - worker/public/index.html
  - agent/src/allowlist.ts
  - agent/src/main.ts
  - agent/src/mouse.ts
  - worker/src/dashboard/css.d.ts
  - worker/src/dashboard/screen.ts
  - worker/src/dashboard/main.ts
  - agent/src/agent.ts
  - worker/src/dashboard/model.ts
  - README.md
  - shared/protocol.ts
  - worker/src/hub.ts
  - worker/package.json
tests:
  - agent/test/attach.test.ts
  - agent/test/connection.test.ts
  - agent/test/hc.test.ts
  - agent/test/mouse.test.ts
  - worker/test/hub.test.ts
  - agent/test/fixtures/hc-attach-framed.bin
  - agent/test/watch.test.ts
  - agent/test/allowlist.test.ts
  - worker/test/screen.test.ts
-->

---
### Requirement: Copy from the screen

The session panel SHALL offer a `複製` button that writes text to the clipboard: while the reading view is off, the emulator's selection; while it is on, the page's selection inside the reading view; and, when that selection is empty or only whitespace, the emulator's live screen rows (not its scrollback) with trailing spaces of every row and empty rows at the end removed, joined with newlines. On success the panel SHALL show `已複製` in its feedback line, cleared after 3 seconds; when the clipboard cannot be written it SHALL show `無法複製`, and when there is no text it SHALL show `畫面沒有內容可複製`. While the program reports the mouse and the reading view is off, a press with Shift held (on macOS also Option) SHALL NOT send a `mouse` command and SHALL start a text selection in the emulator instead.

#### Scenario: No selection copies the screen

- **WHEN** nothing is selected, the live screen rows are `$ ls`, ``, `a  b`, `` and `  `, and the owner presses `複製`
- **THEN** the clipboard holds `$ ls`, ``, `a  b` joined with newlines and the panel shows `已複製`

#### Scenario: The selection wins

- **WHEN** the owner has selected `npm test` in the emulator and presses `複製`
- **THEN** the clipboard holds `npm test`

#### Scenario: Shift-drag selects while the program reports the mouse

- **WHEN** the program has enabled mouse reporting and the owner presses on the screen with Shift held (on macOS also Option) and drags
- **THEN** no `mouse` command is sent and the dragged text is selected


<!-- @trace
source: screen-copy
updated: 2026-12-14
code:
  - worker/public/index.html
  - worker/public/style.css
  - worker/src/dashboard/main.ts
  - worker/src/dashboard/model.ts
  - worker/src/dashboard/screen.ts
tests:
  - worker/test/copy.test.ts
  - demo/check.mjs
  - demo/mock-agent.mjs
-->

---
### Requirement: Screen font size control

The session panel SHALL offer three buttons for the screen's font size: `A−`, `A+` and `自動`. In automatic mode, the default, the font size SHALL be the size that fits the terminal's `cols` into the panel width, kept between 6 and 20 px. `A−` and `A+` SHALL switch to a fixed size one pixel smaller or larger than the shown size rounded to a whole pixel, kept between 6 and 24 px; at a fixed size the screen SHALL scroll sideways when it is wider than the panel. `自動` SHALL return to automatic mode. The page SHALL store the choice in `localStorage` under the key `csr.screenFont` as `"auto"` or a whole number from 6 to 24, SHALL restore it when the page loads, and SHALL fall back to automatic mode for a missing or invalid stored value. Failure to read or write `localStorage` SHALL NOT break the page.

#### Scenario: Automatic size follows the panel width

- **WHEN** automatic mode shows a terminal of a given `cols` in a panel of a given content width
- **THEN** the font size is the width divided by `cols × 0.6`, kept between 6 and 20 px

##### Example: automatic sizes

| Panel content width (px) | cols | Font size (px) | Notes |
| --- | --- | --- | --- |
| 576 | 80 | 12 | fits exactly at 12 |
| 768 | 80 | 16 | wider than 12 px allows; grows |
| 1200 | 80 | 20 | capped at 20 |
| 400 | 100 | 6.67 | shrinks to fit |
| 300 | 200 | 6 | never below 6; the screen scrolls sideways |

#### Scenario: Larger from automatic

- **WHEN** automatic mode shows the screen at 8.4 px and the owner presses `A+`
- **THEN** the screen uses a fixed 9 px and `csr.screenFont` is `9`

##### Example: font size steps

| Shown size | Button | Result |
| --- | --- | --- |
| 8.4 (auto) | A+ | 9 |
| 8.4 (auto) | A− | 7 |
| 6 (fixed) | A− | 6 |
| 24 (fixed) | A+ | 24 |
| 14 (fixed) | 自動 | auto |

#### Scenario: Stored choice restored

- **WHEN** `csr.screenFont` holds `14` and the page loads
- **THEN** the screen uses a fixed 14 px

#### Scenario: Invalid stored value

- **WHEN** `csr.screenFont` holds `"huge"`, `5` or `25`
- **THEN** the screen uses automatic mode


<!-- @trace
source: raise-auto-screen-font-cap
updated: 2026-12-11
code:
  - worker/src/dashboard/model.ts
  - worker/public/style.css
tests:
  - worker/test/screen.test.ts
-->

---
### Requirement: Mouse input on the live screen

While the program in the watched session has enabled mouse reporting (as tracked by the emulator from the stream), the dashboard SHALL turn a mouse press, mouse release or wheel step over the screen into a `mouse` command for that session's `host` and `target`, carrying the 1-based column and row of the cell under the pointer and the button (`left`, `middle` or `right`). On a touch screen a tap SHALL send a `left` `press` followed by a `left` `release` at the tapped cell, and a vertical swipe SHALL send one `wheel-up` or `wheel-down` per row of movement. While mouse reporting is off, the dashboard SHALL send no `mouse` command, and the wheel and vertical swipes SHALL scroll the emulator's own scrollback. A release outside the grid SHALL be sent at the cell of the last press, so the program never keeps a button held. A `mouse` result with `ok: false` SHALL be shown like other action errors.

#### Scenario: Click while reporting is on

- **WHEN** the program in `t4x` on host `macbook` has enabled mouse reporting and the owner clicks the cell at column 10, row 5
- **THEN** the page sends `mouse` with `{ "kind": "press", "button": "left", "col": 10, "row": 5 }` and then with `{ "kind": "release", "button": "left", "col": 10, "row": 5 }`

#### Scenario: Wheel while reporting is off

- **WHEN** the program has not enabled mouse reporting and the owner scrolls the wheel over the screen
- **THEN** no `mouse` command is sent and the emulator scrolls its scrollback

#### Scenario: Swipe while reporting is on

- **WHEN** mouse reporting is on and the owner swipes upward by 3 rows on a phone starting at column 4, row 20
- **THEN** the page sends 3 `mouse` commands with `kind` `wheel-down` at column 4

#### Scenario: Release outside the screen

- **WHEN** mouse reporting is on and the owner presses the left button at column 10, row 5, drags past the edge of the grid and releases there
- **THEN** the page sends `mouse` with `{ "kind": "release", "button": "left", "col": 10, "row": 5 }`

<!-- @trace
source: term-xterm-stream
updated: 2026-12-03
code:
  - agent/src/attach.ts
  - worker/public/style.css
  - agent/src/watch.ts
  - agent/src/hc.ts
  - worker/public/index.html
  - agent/src/allowlist.ts
  - agent/src/main.ts
  - agent/src/mouse.ts
  - worker/src/dashboard/css.d.ts
  - worker/src/dashboard/screen.ts
  - worker/src/dashboard/main.ts
  - agent/src/agent.ts
  - worker/src/dashboard/model.ts
  - README.md
  - shared/protocol.ts
  - worker/src/hub.ts
  - worker/package.json
tests:
  - agent/test/attach.test.ts
  - agent/test/connection.test.ts
  - agent/test/hc.test.ts
  - agent/test/mouse.test.ts
  - worker/test/hub.test.ts
  - agent/test/fixtures/hc-attach-framed.bin
  - agent/test/watch.test.ts
  - agent/test/allowlist.test.ts
  - worker/test/screen.test.ts
-->

---
### Requirement: Answer card for numbered choices

While a session panel is open, the dashboard SHALL parse the emulator's visible rows (not its scrollback), with trailing spaces removed, for a numbered choice list, and SHALL show an answer card above the live screen when the selected session's `status` is `blocked` and a list is found. An option row SHALL be optional spaces, an optional `❯` and spaces, a digit `1`–`9`, a `.`, one or more spaces and non-empty text. The list SHALL be the last group of option rows on the screen, found by walking upward from the last option row through rows that are not option rows until option `1`, skipping rows made only of `─`, `╌` and spaces like other non-option rows, and stopping at two consecutive blank rows. The list SHALL be accepted only when its numbers are exactly `1` to `n` in order with `2 ≤ n ≤ 9` and exactly one option row carries `❯`; it SHALL be rejected when any option text starts with `[ ]`, `[x]`, `[X]` or `[✓]` (multi-select). The card SHALL show the question — the nearest row above option `1` that is not blank and not made only of `─`, `╌` and spaces, at most 3 rows above it, trimmed — or the session's `statusMsg` when there is no such row, and one button per option labelled with its trimmed text including its number (`4. No`), except options whose text starts with `Type something`. A numbered list that is found and rejected as multi-select SHALL end the parse with no card. When no numbered list is found, the dashboard SHALL look for an unnumbered menu: a row containing `Enter to confirm` with, above it and at most 2 blank rows away, a block made of the row carrying `❯` plus the rows directly above and below it, with no blank row between, whose first non-space character is in the same column as the first character after `❯` and its spaces; the menu SHALL be accepted when the block holds 2 to 9 rows, exactly one carries `❯`, and its last row is the last non-blank row above the footer, its question SHALL be found as for a numbered list, and each button SHALL be labelled with the row's trimmed text without a number. When no option button would remain, no card SHALL be shown. Tapping an option button of a numbered list SHALL send the `key` action with the option's number as `key` for the session's `host` and `target`. Tapping option `k` of an unnumbered menu whose `❯` is on option `s` SHALL send `|k − s|` `key` commands of `down` when `k > s` or `up` when `k < s`, then one `key` command of `enter`, each sent only after the previous one's `result` has `ok: true`; the first failed command SHALL end the sequence. While an answer's commands have no `result`, the card's buttons SHALL be disabled; they SHALL also be disabled while the host is offline. The card SHALL be re-evaluated after each `term` frame of the watched session is written and whenever the panel is rendered, and SHALL disappear when the status is not `blocked` or no list is found. When no card is shown, the panel SHALL behave as described in "Act on a selected session". The card's option buttons are not key buttons; the key buttons SHALL still not include `1` through `9`.

#### Scenario: Approval prompt becomes a card

- **WHEN** the panel for `t6` of host `macmini` is open, `t6` has status `blocked`, and the visible screen ends with the permission prompt shown in the example below
- **THEN** the panel shows a card with the question `Do you want to proceed?` and four buttons `1. Yes`, `2. Yes, and always allow access to /tmp/csr-test from this project`, `3. Yes, and switch to auto mode · auto mode handles these prompts for you` and `4. No`

##### Example: permission prompt

- **GIVEN** visible rows ending with ` Do you want to proceed?`, ` ❯ 1. Yes`, `   2. Yes, and always allow access to /tmp/csr-test from this project`, `   3. Yes, and switch to auto mode · auto mode handles these prompts for you`, `   4. No`, ``, ` Esc to cancel · Tab to amend`
- **WHEN** the rows are parsed
- **THEN** the result has question `Do you want to proceed?` and options 1–4, option 1 selected

#### Scenario: Question with descriptions becomes a card

- **WHEN** the selected session is `blocked` and its visible rows end with the AskUserQuestion prompt in the example below
- **THEN** the card shows the question `Which colour should the button be?` and buttons `1. Red`, `2. Blue`, `3. Green` and `5. Chat about this`, and no button for `4. Type something.`

##### Example: single-select question

- **GIVEN** visible rows ending with ` ☐ Colour`, `Which colour should the button be?`, `❯ 1. Red`, `     Warm and loud`, `  2. Blue`, `     Cool and calm`, `  3. Green`, `     Fresh`, `  4. Type something.`, a row of `─`, `  5. Chat about this`, `Enter to select · ↑/↓ to navigate · Esc to cancel`
- **WHEN** the rows are parsed
- **THEN** the result is numbered with options 1–5, option 1 selected, option 4 free text, and question `Which colour should the button be?`

#### Scenario: Tap an option

- **WHEN** the card for `t6` of host `macmini` shows `4. No` and the owner taps it
- **THEN** the page sends `{ "type": "cmd", "host": "macmini", "action": "key", "target": "t6", "key": "4" }` and the card's buttons stay disabled until the `result` arrives

#### Scenario: Unnumbered menu becomes a card

- **WHEN** the selected session is `blocked` and its visible rows end with the folder-trust menu in the example below
- **THEN** the card shows buttons `No, exit` and `Yes, I trust this folder`, and no button for `Security guide`

##### Example: folder-trust menu

- **GIVEN** visible rows ending with ` Security guide`, ` ❯ No, exit`, `   Yes, I trust this folder`, ``, ` Enter to confirm · Esc to cancel`
- **WHEN** the rows are parsed
- **THEN** the result is unnumbered with options `No, exit` (selected) and `Yes, I trust this folder`, and question `Security guide`

#### Scenario: Answer an unnumbered menu

- **WHEN** the card for `t5g` of host `macbook` shows the folder-trust menu with `❯` on `No, exit` and the owner taps `Yes, I trust this folder`
- **THEN** the page sends `{ "action": "key", "target": "t5g", "key": "down" }`, and after its `result` with `ok: true` sends `{ "action": "key", "target": "t5g", "key": "enter" }`

##### Example: arrow presses for an unnumbered answer

| Options | `❯` on | Tapped | Commands sent in order |
| ----- | ----- | ----- | ----- |
| 2 | 1 | 2 | `down`, `enter` |
| 3 | 3 | 1 | `up`, `up`, `enter` |
| 3 | 2 | 2 | `enter` |

#### Scenario: Failed arrow press ends the answer

- **WHEN** an unnumbered answer needs `down`, `down`, `enter` and the first `down` returns `{ "ok": false, "error": "hc_failed", "detail": "timed out" }`
- **THEN** no further command is sent and the panel shows `hc_failed: timed out`

#### Scenario: No card when not waiting

- **WHEN** the visible screen holds the permission prompt but the session's status is `working`
- **THEN** no answer card is shown

#### Scenario: Unrecognised screens show no card

- **WHEN** the selected session is `blocked` and its visible rows are one of the cases below
- **THEN** no answer card is shown and the key buttons and prompt box work as before

##### Example: rejected lists

| Visible rows (relevant part) | Reason |
| ----- | ----- |
| ` ❯ 1. [ ] Alpha`, `   2. [x] Beta` | multi-select |
| `   1. Yes`, `   2. No` | no `❯` row |
| ` ❯ 1. Yes`, `   3. No` | numbers not 1..n |
| ` ❯ 1. Only` | fewer than 2 options |
| `Waiting for your reply` | no option rows |
| ` ❯ No, exit`, `   Yes, I trust this folder` with no `Enter to confirm` row below | unnumbered menu without its footer |
| `❯ 1. [ ] A`, `  2. [ ] B`, ``, `Enter to confirm · Esc to cancel` | multi-select never falls back to the unnumbered rule |

#### Scenario: Free-text option has no button

- **WHEN** the parsed list is ` ❯ 1. Red`, `   2. Blue`, `   3. Type something.`
- **THEN** the card shows buttons `1. Red` and `2. Blue` and no button for option 3

#### Scenario: Card follows the screen

- **WHEN** a card is shown and a `term` frame is written after which the visible rows no longer hold a list
- **THEN** the card disappears

<!-- @trace
source: dashboard-answer-card
updated: 2026-12-03
code:
  - worker/vitest.config.ts
  - worker/src/dashboard/main.ts
  - worker/package.json
  - worker/public/style.css
  - worker/src/dashboard/model.ts
  - worker/src/dashboard/screen.ts
  - worker/public/index.html
  - worker/tsconfig.json
  - agent/src/watch.ts
tests:
  - agent/test/connection.test.ts
  - worker/test/fixtures/answer-permission.txt
  - worker/test/feedback.test.ts
  - worker/test/fixtures/answer-trust.txt
  - worker/test/answer.test.ts
  - worker/test/fixtures/answer-multiselect.txt
  - agent/test/watch.test.ts
  - worker/test/screen.test.ts
  - worker/test/fixtures/answer-question.txt
-->

---
### Requirement: Installable as a home-screen app

The dashboard SHALL link a web app manifest at `/manifest.webmanifest` with `crossorigin="use-credentials"`, so the Cloudflare Access cookie is sent when the browser fetches it. The manifest SHALL declare `name` and `short_name` from the Worker configuration, `start_url` `/`, `scope` `/`, `display` `standalone`, `background_color` and `theme_color` `#101418`, and PNG icons of 192×192 and 512×512 pixels; the page SHALL also link a 180×180 `apple-touch-icon`. The app name SHALL be the trimmed `APP_NAME` var, or `Claude sessions` when it is unset or blank; the short name SHALL be the trimmed `APP_SHORT_NAME` var, or else the trimmed `APP_NAME`, or else `Claude`. The page's `<title>` and header `<h1>` SHALL show the app name and its `apple-mobile-web-app-title` SHALL carry the short name; the names SHALL appear as text, never as markup. The page SHALL register the service worker `/sw.js` with scope `/` when `navigator.serviceWorker` exists. The service worker SHALL NOT register a `fetch` listener and SHALL NOT use the Cache API, so every request reaches the network and the Access check as before.

#### Scenario: Manifest fetched through Access

- **WHEN** a signed-in browser loads `/` and fetches the manifest
- **THEN** the manifest request carries the Access cookie and the Worker answers 200 with the manifest JSON

#### Scenario: No offline cache

- **WHEN** the service worker is active and the network is unreachable
- **THEN** loading `/` fails as it did before this change, and `caches.keys()` in the page returns an empty list

#### Scenario: Default names

- **WHEN** neither `APP_NAME` nor `APP_SHORT_NAME` is set and a signed-in browser fetches the manifest and `/`
- **THEN** the manifest has `name` `Claude sessions` and `short_name` `Claude`, the `<title>` and `<h1>` are `Claude sessions`, and `apple-mobile-web-app-title` is `Claude`

#### Scenario: Configured names

- **WHEN** the Worker is deployed with configured names and a signed-in browser fetches the manifest and `/`
- **THEN** the manifest, `<title>`, `<h1>` and `apple-mobile-web-app-title` carry the configured names, and the other manifest fields are unchanged

##### Example: name resolution

| APP_NAME | APP_SHORT_NAME | name / title / h1 | short_name / apple title |
| -------- | -------------- | ----------------- | ------------------------ |
| (unset) | (unset) | Claude sessions | Claude |
| `Studio` | `St` | Studio | St |
| `Studio` | (unset) | Studio | Studio |
| `"  "` | `St` | Claude sessions | St |

#### Scenario: Name with markup characters

- **WHEN** `APP_NAME` is `A <b>&"x` and a signed-in browser loads `/`
- **THEN** the `<title>` and `<h1>` text is `A <b>&"x` with no `<b>` element in the page, and the manifest `name` is the JSON string `A <b>&"x`


<!-- @trace
source: configurable-app-name
updated: 2026-12-10
code:
  - worker/vitest.config.ts
  - worker/src/index.ts
  - worker/wrangler.example.jsonc
  - worker/src/app-name.ts
  - docs/setup.md
tests:
  - worker/test/app-name.test.ts
  - worker/test/auth.test.ts
  - worker/test/app-name-served.test.ts
-->

---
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

---
### Requirement: Session report on rows and the panel

When a listed terminal carries `report`, its session row SHALL show one more line holding a posting label — `已貼` when `report.postedUrl` is set (an empty string included, which means the agent posted it but the CLI printed no URL) or `post` is `posted`, `待確認` when `post` is `review` without `postedUrl`, `未貼` when `post` is `none` — followed by `summary` clamped to two visual lines and the age of `report.at` computed as for recaps. The session panel SHALL show the whole report: `#<issue>` (when not `null`), summary, and the commits, verification, blockers and decisions lists when non-empty, plus a link to `postedUrl` opening in a new tab with `rel="noopener"` when it starts with `https://`. When a terminal carries `reportInvalid` instead, its row and panel SHALL show `回報格式錯誤` with that age. Every report string SHALL be inserted as text, never parsed as HTML. The report SHALL NOT change the row's label, status, grouping, sorting or filtering.

#### Scenario: Review report on the row

- **WHEN** `macbook` reports `t4w` with `report` `{ post: "review", summary: "p95 從 820 ms 降到 310 ms", at: <now − 5 min> }`
- **THEN** the row for `t4w` shows `待確認`, `p95 從 820 ms 降到 310 ms` and `5 分鐘前`

#### Scenario: Markup in a report is text

- **WHEN** a report's summary is `<img src=x onerror=alert(1)>`
- **THEN** the row and panel show those characters and no image element is created

##### Example: posting label

| post | postedUrl | Label |
| ---- | --------- | ----- |
| `posted` | `https://github.com/o/r/issues/12#issuecomment-1` | `已貼` |
| `review` | — | `待確認` |
| `review` | `https://…` (posted from the dashboard) | `已貼` |
| `posted` | — (its `url` was not https, so the agent dropped it) | `已貼` |
| `review` | `""` (the agent posted it; the CLI printed no URL) | `已貼` |
| `none` | — | `未貼` |

---
### Requirement: Report inbox

The dashboard SHALL show, directly below the "Needs input" group and above the host groups, a group titled `待處理回報` listing every listed terminal whose `report` either has `post` `review` with no `postedUrl`, or has non-empty `decisions` and an `id` not recorded in this browser as answered. Each entry SHALL show host, label and summary, and tapping it SHALL select that terminal. The group SHALL be hidden when empty and SHALL update when a snapshot or `status` frame arrives. Answered report ids SHALL be kept in this browser's `localStorage`, at most the latest 200.

#### Scenario: Review report enters the inbox

- **WHEN** `macmini` `t6` carries a report with `post` `review` and no `postedUrl`
- **THEN** `t6` appears under `待處理回報` with `macmini`, its label and summary

#### Scenario: Posted report leaves the inbox

- **WHEN** the next snapshot gives that report a `postedUrl` and it has no decisions
- **THEN** `t6` is no longer listed under `待處理回報`

---
### Requirement: Answer a report decision

In the panel, each decision SHALL show its question and one button per option. Pressing an option SHALL send `send` to the terminal's host with `target` the terminal and `text` `<question> → <option>`, cut to the `send` text limit, show the outcome as other input actions do, and on `ok: true` record the report id as answered in this browser.

#### Scenario: Pick an option

- **WHEN** `macbook` `t4w`'s report has decision `要不要加記住我？` with options `要` and `不要`, and the owner presses `要`
- **THEN** the page sends `{ "type": "cmd", "host": "macbook", "action": "send", "target": "t4w", "text": "要不要加記住我？ → 要" }`, and after `ok: true` the report counts as answered

---
### Requirement: Post a report from the dashboard

The panel and the inbox entry SHALL show a 「貼到 issue」 button when the report's `issue` is not `null`, `post` is `review`, and there is no `postedUrl`. Pressing it SHALL send `{ "action": "post-report", "host", "target", "text": <report.id> }`, show `貼出中…` and disable the button until the result arrives. On `ok: true` it SHALL show the returned URL as a link; on failure or timeout it SHALL show the error code (and `detail` when present) and enable the button again.

#### Scenario: Post a review report

- **WHEN** the owner presses 「貼到 issue」 on `macbook` `t4w` whose report id is `41c4077e-0bfa-4794-b191-424c06fb41b1`
- **THEN** the page sends `{ "type": "cmd", "host": "macbook", "action": "post-report", "target": "t4w", "text": "41c4077e-0bfa-4794-b191-424c06fb41b1" }` and shows `貼出中…`

#### Scenario: Report replaced before posting

- **WHEN** the result is `{ ok: false, error: "report_changed" }`
- **THEN** the panel shows `report_changed` and the button is enabled again

---
### Requirement: Hand off a report's issue

The panel SHALL show a 「接手」 button when the selected terminal's report has a non-null `issue`. Pressing it SHALL show a host select listing every online host (A→Z) with the terminal's host preselected, a 目錄 field prefilled with the terminal's `dir` shown only while the chosen host is not the terminal's host, and a 開始 button. When the report has `post` `review` and no `postedUrl`, it SHALL also show `這份回報還沒貼到 issue，下一手看不到。` next to the 「貼到 issue」 button, and 開始 SHALL stay enabled. 開始 SHALL send `create` to the chosen host with `text` `#<issue> 接手` and `issue` `<issue>`, and with `target` the terminal when the chosen host is the terminal's host, otherwise `cwd` the trimmed 目錄 value and no `target`; it SHALL be disabled while that field is empty after trimming or the chosen host is offline. It SHALL show `建立中…` until the result arrives, select the session at `data.address` on the chosen host on `ok: true`, and show the error code otherwise.

#### Scenario: Hand off to another host

- **WHEN** `macbook` `t4w` (dir `/Users/x/git/myAgent`) has a report for issue `12` posted, `macmini` is online, the owner presses 「接手」, picks `macmini`, presses 開始, and the result is `{ ok: true, data: { address: "t9a" } }`
- **THEN** the page sent `{ "type": "cmd", "host": "macmini", "action": "create", "cwd": "/Users/x/git/myAgent", "text": "#12 接手", "issue": 12 }` and selects `macmini` `t9a`

#### Scenario: Unposted report reminder

- **WHEN** the owner presses 「接手」 on a terminal whose report has `post` `review` and no `postedUrl`
- **THEN** the panel shows `這份回報還沒貼到 issue，下一手看不到。` and 開始 is enabled

#### Scenario: No issue, no hand-off

- **WHEN** the selected terminal's report has `issue` `null`
- **THEN** no 「接手」 button is shown

---
### Requirement: Single-space page

When the page URL carries a `space` query parameter that is not blank after trimming, the dashboard SHALL act as the page of that space: the session list, the sessions-needing-input list and the report inbox SHALL hold only rows whose workspace (as derived for workspace grouping) equals the trimmed value, on every host, and selecting, acting on, reading, closing and reporting on those sessions SHALL work as on the main page. The header SHALL show the space name and a link `全部` to `/`, and the document title SHALL be the space name, ` · `, and the page's original title. While at least one host is online and the space has at least one row, a "＋" beside the space name SHALL open the form of "Create a session from a workspace group" for that space's workspace group, with the same host choice, 目錄 prefill and `create` command whatever grouping the space page uses. When the space has no row, the list area SHALL show `沒有 <space> 的 session` and no "＋". Host online and offline states SHALL still be shown for every host. A `host` and `address` in the same URL SHALL open that session once its host lists it, as on the main page, and the URL SHALL then be replaced with `/?space=<space>` (encoded) instead of `/`.

#### Scenario: Only the space's sessions

- **WHEN** hosts `macbook` and `macmini` list `myAgent / 1` (`t6s`, macbook), `myAgent / 1` (`t12`, macmini) and `newssite / 2` (`t4c`, macbook), and the page is opened at `/?space=myAgent`
- **THEN** the list shows `t6s` and `t12`, grouped by host, and not `t4c`; the header reads `myAgent` with a `全部` link; the title starts with `myAgent · `

#### Scenario: Needs input and reports stay in the space

- **WHEN** on `/?space=myAgent`, session `t4c` in workspace `newssite` is blocked and carries a `review` report
- **THEN** neither the sessions-needing-input list nor the report inbox shows `t4c`

#### Scenario: Create from the space header

- **WHEN** on `/?space=myAgent` grouped by host, only `macbook` is online and the space holds `t6s` on `macbook`, and the owner presses "＋", types `fix` and presses 建立
- **THEN** the page sends `{ "action": "create", "host": "macbook", "target": "t6s", "text": "fix" }`

#### Scenario: Unknown space

- **WHEN** the page is opened at `/?space=nothing-here` and no row has that workspace
- **THEN** the list area shows `沒有 nothing-here 的 session` and no "＋"

#### Scenario: Notification link on a space page

- **WHEN** the page is opened at `/?space=myAgent&host=macbook&address=t6s` and `macbook` lists `t6s`
- **THEN** session `t6s` is selected and the URL becomes `/?space=myAgent`

##### Example: space from the URL

| Query string | Page |
| --- | --- |
| (none) | main page |
| `?space=` | main page |
| `?space=%20%20` | main page |
| `?space=myAgent` | space `myAgent` |
| `?space=pts%20news%20site` | space `pts news site` |
| `?space=%20myAgent%20` | space `myAgent` |
| `?host=macbook&address=t6s` | main page |


<!-- @trace
source: space-page
updated: 2026-12-14
code:
  - worker/tsconfig.json
  - worker/package.json
  - worker/src/dashboard/model.ts
  - worker/src/dashboard/main.ts
  - worker/tsconfig.dashboard.json
  - worker/public/index.html
  - demo/check.mjs
  - worker/public/style.css
  - worker/vitest.config.ts
tests:
  - worker/test/space.test.ts
-->

---
### Requirement: Open a space in its own tab

While the main page's list is grouped by workspace, each workspace group header SHALL show a "↗" link, labelled `在新分頁開啟 <group> space` for assistive technology, whose target is `/?space=` followed by the group key encoded with `encodeURIComponent`, opening in a new browsing context with `rel="noopener"`. It SHALL NOT be shown under host or status grouping or on a space page. Activating it SHALL NOT collapse or expand the group.

#### Scenario: Link on a workspace group

- **WHEN** the main page is grouped by workspace and shows group `pts news site`
- **THEN** its header has a "↗" link to `/?space=pts%20news%20site` that opens in a new tab

#### Scenario: No link under host grouping

- **WHEN** the main page is grouped by host
- **THEN** no group header shows a "↗" link

<!-- @trace
source: space-page
updated: 2026-12-14
code:
  - worker/tsconfig.json
  - worker/package.json
  - worker/src/dashboard/model.ts
  - worker/src/dashboard/main.ts
  - worker/tsconfig.dashboard.json
  - worker/public/index.html
  - demo/check.mjs
  - worker/public/style.css
  - worker/vitest.config.ts
tests:
  - worker/test/space.test.ts
-->

---
### Requirement: Reload button in the installed app

When the page runs in standalone display mode, meaning `matchMedia("(display-mode: standalone)")` matches or `navigator.standalone` is `true` (iOS home-screen app), the header SHALL show a `↻` button with the accessible name `重新載入` beside the connection status, and pressing it SHALL reload the page. Otherwise the button SHALL NOT be shown. The decision SHALL be made once when the page loads.

#### Scenario: Installed app

- **WHEN** the dashboard is opened from the home screen and `matchMedia("(display-mode: standalone)")` matches
- **THEN** the header shows the `↻` button, and pressing it reloads the page

#### Scenario: Browser tab

- **WHEN** the dashboard is opened in a browser tab where the display mode is `browser` and `navigator.standalone` is not `true`
- **THEN** the header shows no reload button

##### Example: standalone detection

| display-mode standalone matches | navigator.standalone | Button shown |
| --- | --- | --- |
| true | (absent) | yes |
| false | true | yes |
| false | false | no |
| false | (absent) | no |
| (matchMedia unavailable) | (absent) | no |

<!-- @trace
source: pwa-reload-button
updated: 2026-12-15
code:
  - worker/tsconfig.json
  - worker/vitest.config.ts
  - worker/public/style.css
  - worker/src/dashboard/main.ts
  - worker/src/dashboard/model.ts
  - worker/tsconfig.dashboard.json
  - demo/check.mjs
  - worker/package.json
  - worker/public/index.html
tests:
  - worker/test/reload.test.ts
-->

---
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


<!-- @trace
source: skill-hints-in-prompt
updated: 2026-12-15
code:
  - demo/shoot.mjs
  - worker/public/style.css
  - worker/tsconfig.json
  - shared/protocol.ts
  - worker/src/dashboard/main.ts
  - docs/images/answer-flow.webp
  - docs/images/skills.png
  - worker/package.json
  - docs/images/answer.png
  - demo/check.mjs
  - docs/images/skills-panel.png
  - worker/src/dashboard/skills.ts
  - demo/run.sh
  - worker/vitest.config.ts
  - agent/src/allowlist.ts
  - worker/public/index.html
  - demo/mock-agent.mjs
  - README.md
  - worker/tsconfig.dashboard.json
  - agent/src/skills.ts
tests:
  - agent/test/allowlist.test.ts
  - agent/test/skills.test.ts
  - worker/test/skills.test.ts
-->

---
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

<!-- @trace
source: skill-hints-in-prompt
updated: 2026-12-15
code:
  - demo/shoot.mjs
  - worker/public/style.css
  - worker/tsconfig.json
  - shared/protocol.ts
  - worker/src/dashboard/main.ts
  - docs/images/answer-flow.webp
  - docs/images/skills.png
  - worker/package.json
  - docs/images/answer.png
  - demo/check.mjs
  - docs/images/skills-panel.png
  - worker/src/dashboard/skills.ts
  - demo/run.sh
  - worker/vitest.config.ts
  - agent/src/allowlist.ts
  - worker/public/index.html
  - demo/mock-agent.mjs
  - README.md
  - worker/tsconfig.dashboard.json
  - agent/src/skills.ts
tests:
  - agent/test/allowlist.test.ts
  - agent/test/skills.test.ts
  - worker/test/skills.test.ts
-->

---
### Requirement: Create form warns about a missing report skill

While the create form has a host, and the launcher it will use has `reportSkill: false` — the chosen one when the agent select is shown, otherwise the host's `defaultLauncher` (or its first launcher when that is not listed) — the form SHALL show, below the agent select's place, `這個帳號沒有安裝 csr-report skill，它的 session 不會產生回報；安裝指令見這台主機的 agent log。`; otherwise that notice SHALL be hidden. Changing the selected launcher or the host, or a new snapshot of that host, SHALL update it.

#### Scenario: Notice for an account without the skill

- **WHEN** the create form for `macbook` offers `Claude Code` and `Claude Code（公司）`, and the snapshot lists `claude-work` with `reportSkill: false`
- **THEN** choosing `Claude Code（公司）` shows the notice, and choosing `Claude Code` hides it

#### Scenario: Host with a single launcher

- **WHEN** the create form is for `macmini`, whose snapshot lists only `{ "id": "claude", "label": "Claude Code", "reportSkill": false }`, so no agent select is shown
- **THEN** the form still shows the notice

---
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
