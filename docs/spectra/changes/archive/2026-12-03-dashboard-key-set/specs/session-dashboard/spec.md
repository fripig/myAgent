## MODIFIED Requirements

### Requirement: Act on a selected session

When the owner selects a terminal, the dashboard SHALL request `read` for that terminal's host and display the returned text, and SHALL offer exactly six key buttons — `↑` (`up`), `↓` (`down`), `Tab` (`tab`), `Enter` (`enter`), `Esc` (`esc`) and `End` (`end`) — plus a prompt box that sends `send` and an Interrupt button that sends `interrupt`, each carrying the terminal's `host`; it SHALL NOT offer buttons for `1` through `9`. After any input action it SHALL request `read` again.

#### Scenario: Answer an approval

- **WHEN** the owner selects session `t6` of host `macmini` showing an approval prompt and presses the `Enter` button
- **THEN** the page sends `{ "type": "cmd", "host": "macmini", "action": "key", "target": "t6", "key": "enter" }` and then refreshes the screen text

#### Scenario: Key buttons offered

- **WHEN** the owner selects any session
- **THEN** the panel shows key buttons for `up`, `down`, `tab`, `enter`, `esc` and `end`, and no button for any of `1` through `9`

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
