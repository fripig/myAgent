## ADDED Requirements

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

## MODIFIED Requirements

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
