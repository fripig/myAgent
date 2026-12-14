## Context

The live screen in the session panel is an xterm.js emulator inside the scrollable `#term-screen` area. `onTerm` in `worker/src/dashboard/main.ts` pins the area to its bottom after a reset frame and after any frame while the area is within 40 px of its bottom (`atBottom` in `worker/src/dashboard/model.ts`). `setScreenFont` uses the same bottom pin when the font size changes. Sessions created by the dashboard are 200×120, and Claude Code draws its input box on the last rows, so a short conversation sits above a long blank run and the bottom pin hides it (issue #5; root cause comment https://github.com/fripig/myAgent/issues/5#issuecomment-7698862579).

A second shape was found in the task 2.2 live check (2026-12-14, `evidence/t70-screen.txt`): a session freshly created from the dashboard on macbook showed content only in rows 1–16 of 120 (banner, one exchange, input box, status lines) and blank rows to the end, so the input box is not on the last rows and the first rule (a blank run above the last non-blank row) found no anchor and kept the bottom, which was blank.

Measured on macbook2, 2026-12-14, with `hc read` on 25 live Claude Code terminals: blank runs inside a conversation are 1 or 2 rows long; the run between a short conversation and the input box was 26, 49, 64 and 107 rows on the four terminals that had one.

## Goals / Non-Goals

**Goals:**

- Opening a session shows its last conversation row even when the terminal is much taller than the panel.
- Sessions whose conversation fills the screen behave exactly as today (bottom).
- Following new output and leaving the owner's own scroll position alone keep working.

**Non-Goals:**

- Changing created terminals' size, the agent, the relay or the `term` frame protocol.
- The reading view's scroll behaviour.
- Removing or collapsing rows inside the emulator.

## Decisions

### Anchor on the last conversation row above a long blank run

The followed position is decided from the emulator's visible rows: find the lowest run of at least 4 consecutive blank rows that has a non-blank row above it, counting the trailing run below the last non-blank row (blank rows to the end of the screen) as a run; the last non-blank row above that run is the anchor. The trailing run covers a fresh session, whose input box follows its content instead of sitting on the last rows. If the anchor would be out of view at the bottom, show it as the last row in view; otherwise use the bottom. The threshold 4 is above the longest blank run measured inside a conversation (2) and far below the shortest measured gap before the input box (26); a later Claude Code layout with longer paragraph gaps would be found by the same `hc read` measurement and only changes the constant.

Alternatives considered: scrolling to the top (hides the newest output of long sessions); scrolling to the cursor row (the cursor sits in the input box at the bottom, same as today); shrinking the font to fit all rows (120 rows become unreadable on a phone).

### Follow state instead of the bottom test

A `following` flag replaces "pin when at bottom". It is set on every reset, and updated on every `scroll` event of the screen area: true when the area is within the existing 40 px slack of the last followed scroll position or of its bottom, false otherwise. Programmatic scrolls land on the followed position, so they keep the flag true without a separate guard. Swipes that move the area fire `scroll` and update the flag the same way.

Alternative considered: keep `atBottom` and only change the reset case. Rejected because the next frame after a reset at the anchor position would see "not at bottom" and stop following, so new output would scroll out of view.

### Pure decision function in the model

`followedRow(rows, viewRows)` in `worker/src/dashboard/model.ts` returns the 0-based anchor row to show as the last row in view, or `null` for the bottom. All row logic is unit-tested there; `main.ts` only converts the row to a `scrollTop` using `Screen.grid()` (cell height and the cells' page position).

## Implementation Contract

- Behaviour: opening `t54`-shaped sessions shows conversation rows 12–51 in a 40-row view (1-based); `t70`-shaped sessions (content in rows 1–16 of 120, then blank) open with rows 1–40 in view; sessions without a blank run of 4 or more (trailing or above the bottom block), or whose anchor is already in view, open at the bottom; while following, each written frame re-applies the followed position; after the owner scrolls away the area does not move until the owner returns to the followed position or the bottom; a font size change keeps following if it was on.
- Interface: `export const FOLLOW_GAP_ROWS = 4` and `export function followedRow(rows: readonly string[], viewRows: number): number | null` in `worker/src/dashboard/model.ts`. `rows` are `Screen.visibleRows()` (trailing spaces already removed); a row is blank when it is the empty string after trimming spaces; `viewRows` is `Math.floor(area.clientHeight / grid().cellHeight)`. Returns `null` when `viewRows >= rows.length`, when there is no qualifying blank run or no non-blank row above it, or when the anchor index is `>= rows.length - viewRows`.
- Scroll conversion in `main.ts`: target `scrollTop` for anchor `a` = (top of the cells relative to the area's content, i.e. `grid().top - area.getBoundingClientRect().top + area.scrollTop`) + `(a + 1) * cellHeight - area.clientHeight`, clamped to `[0, scrollHeight - clientHeight]`; `null` means `scrollHeight`. The last applied target is kept for the follow test.
- Failure modes: a zero `cellHeight` or zero `clientHeight` (panel hidden, e.g. reading view on) falls back to the bottom, the current behaviour. No new error is shown.
- Acceptance: unit tests in `worker/test/screen.test.ts` cover every row of the spec's followed-position table plus the `t54` fixture `worker/test/fixtures/screen-short-conversation.txt` (120 rows → `followedRow(rows, 40) === 50`) and the `t70` fixture `worker/test/fixtures/screen-fresh-session.txt` (120 rows → `followedRow(rows, 40) === 15`); `npm test` in `worker/` passes; opening `t54` on macbook2 in the dashboard shows the #4 summary without scrolling.
- Scope: in scope are `followedRow`, the follow flag, `onTerm` and `setScreenFont` scroll handling. Out of scope: the reading view, the answer card, mouse mapping, the agent.

## Risks / Trade-offs

- [The input box is out of view when the anchor rule applies] → The owner scrolls down one swipe to reach it; key buttons and the answer card are outside the screen area and stay usable.
- [A program other than Claude Code with a deliberate large blank area] → Shown from its last content row instead of the bottom; the owner can scroll, and following resumes at the bottom.
- [Threshold 4 is based on one day of measurements] → Re-measure with `hc read` across live terminals if Claude Code's layout changes; only `FOLLOW_GAP_ROWS` changes.
