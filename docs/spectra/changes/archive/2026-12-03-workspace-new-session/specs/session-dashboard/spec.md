## ADDED Requirements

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
