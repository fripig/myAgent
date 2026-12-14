## MODIFIED Requirements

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
