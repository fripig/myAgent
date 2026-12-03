# session-dashboard Specification

## Purpose

The session dashboard is the web page the owner opens on a phone or desktop to find any Claude Code session across host computers by its Herdr name, see which ones need input and why, and answer or prompt them without switching apps.

## Requirements

### Requirement: Sessions grouped by host and labelled by Herdr name

The dashboard SHALL list only terminals whose `agent` is `claude-code`, grouped by the `host` of the snapshot or status frame that reported them, and SHALL label each terminal with its `where` value, else its `name`, else the last path segment of its `cwd`, and show its `status`.

#### Scenario: Two hosts

- **WHEN** host `macbook` reports `t4w` (claude-code) and `t2` (zsh), and host `macmini` reports `t1` (claude-code)
- **THEN** the page shows `t4w` under `macbook` and `t1` under `macmini`, and does not show `t2`

##### Example: label fallback

| where | name | cwd | Label |
| ----- | ---- | --- | ----- |
| `newssite / #303 GeneApi` | (absent) | `/Users/x/git/pts/newssite` | `newssite / #303 GeneApi` |
| (absent) | `csr-test` | `/tmp/csr-test` | `csr-test` |
| (absent) | (absent) | `/Users/x/git/pts/newssite` | `newssite` |

---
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

The dashboard SHALL mark a host's group "offline" and disable the input controls for that host's terminals while the latest `agent` frame for that host says `online: false`, keeping its last snapshot visible and marked stale, and SHALL leave other hosts' controls enabled. It SHALL display the `error` code of any failed `result`. A command with no `result` within 15 seconds SHALL be shown as timed out.

#### Scenario: One host goes offline

- **WHEN** the page receives `{ "type": "agent", "host": "macbook", "online": false }` while `macmini` is online
- **THEN** the `macbook` group is marked offline with its controls disabled, its sessions remain listed, and `macmini` sessions stay usable

#### Scenario: Refused command

- **WHEN** a `result` arrives with `ok: false, error: "target_not_allowed"`
- **THEN** the page shows `target_not_allowed` next to the selected session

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