## MODIFIED Requirements

### Requirement: Act on a selected session

When the owner selects a terminal, the dashboard SHALL show that terminal's live screen as described in "Live screen while a session is open", and SHALL offer exactly six key buttons — `↑` (`up`), `↓` (`down`), `Tab` (`tab`), `Enter` (`enter`), `Esc` (`esc`) and `End` (`end`) — plus a prompt box that sends `send` and an Interrupt button that sends `interrupt`, each carrying the terminal's `host`; it SHALL NOT offer buttons for `1` through `9`. It SHALL NOT request `read` after an input action, because the live screen shows the result.

#### Scenario: Answer an approval

- **WHEN** the owner selects session `t6` of host `macmini` showing an approval prompt and presses the `Enter` button
- **THEN** the page sends `{ "type": "cmd", "host": "macmini", "action": "key", "target": "t6", "key": "enter" }` and sends no `read`

#### Scenario: Key buttons offered

- **WHEN** the owner selects any session
- **THEN** the panel shows key buttons for `up`, `down`, `tab`, `enter`, `esc` and `end`, and no button for any of `1` through `9`

### Requirement: Live screen while a session is open

While a session panel is open and the page is visible, the dashboard SHALL send `watch` for that session's `host` and `target` when the session is selected, repeat `watch` every 10 seconds, and send `unwatch` when the panel closes, another session is selected, or the page becomes hidden (sending `watch` again when it becomes visible). It SHALL render the screen with a terminal emulator (xterm.js) that keeps at least 1000 lines of scrollback and does not accept keyboard input. For each `term` frame of the watched session it SHALL: when the frame has `"reset": true`, clear the emulator and its scrollback and accept the frame regardless of `seq`; otherwise apply the frame only when its `seq` is one more than the last applied `seq`; resize the emulator to the frame's `cols` and `rows` when they differ from its current size; then write the base64-decoded `data` to the emulator. A frame without `reset` whose `seq` is not one more than the last applied `seq` SHALL be ignored and SHALL cause the page to send `unwatch` and then `watch` so the next frame resets the screen. The emulator SHALL always use the terminal's own `cols` and `rows`, with its font size set as described in "Screen font size control"; the page SHALL NOT ask the agent to resize the terminal. When the emulator is taller than the space the panel gives it, the screen area SHALL scroll vertically; it SHALL be scrolled to the bottom after a reset frame and SHALL stay at the bottom as frames arrive while the owner has not scrolled away from it. A vertical swipe on the screen while mouse reporting is off SHALL first scroll the screen area and only the remainder beyond its top or bottom edge SHALL scroll the emulator's scrollback. The refresh button SHALL send `unwatch` and then `watch` for the selected session.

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

- **WHEN** a session of 120 rows is shown in a panel that has room for 40 rows
- **THEN** the screen area scrolls vertically, starts scrolled to the bottom, and its last row can be seen

##### Example: swipe split between the screen area and the scrollback

| Swipe (px, positive = towards newer) | Screen area scrollTop / max | Screen area moves | Scrollback gets |
| --- | --- | --- | --- |
| 100 | 0 / 500 | 100 | 0 |
| 100 | 450 / 500 | 50 | 50 |
| -100 | 30 / 500 | -30 | -70 |
| -100 | 0 / 0 | 0 | -100 |

#### Scenario: Hidden page stops watching

- **WHEN** the panel for `t4x` is open and the page becomes hidden
- **THEN** the page sends `unwatch` for `t4x` and sends no further `watch` until it is visible again

## ADDED Requirements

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


### Requirement: Screen font size control

The session panel SHALL offer three buttons for the screen's font size: `A−`, `A+` and `自動`. In automatic mode, the default, the font size SHALL be the size that fits the terminal's `cols` into the panel width, kept between 6 and 12 px. `A−` and `A+` SHALL switch to a fixed size one pixel smaller or larger than the shown size rounded to a whole pixel, kept between 6 and 24 px; at a fixed size the screen SHALL scroll sideways when it is wider than the panel. `自動` SHALL return to automatic mode. The page SHALL store the choice in `localStorage` under the key `csr.screenFont` as `"auto"` or a whole number from 6 to 24, SHALL restore it when the page loads, and SHALL fall back to automatic mode for a missing or invalid stored value. Failure to read or write `localStorage` SHALL NOT break the page.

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
