## Problem

When the owner opens a session whose conversation is short in a terminal taller than the panel, the dashboard's live screen shows only blank rows and Claude Code's empty input box, so the owner believes the session has no conversation (GitHub issue #5). Measured on macbook2 on 2026-12-14: session `t54` (200×120, created by the dashboard's `create`) holds its whole conversation in rows 2–51, rows 52–115 are blank, and the input box and status lines fill rows 116–120. Sessions `t53` and `t55` show the same shape with 49 and 107 blank rows before the input box.

## Root Cause

Claude Code draws its input box on the terminal's last rows and its conversation from the top, leaving a run of blank rows between them while the conversation is shorter than the terminal. The "Live screen while a session is open" requirement makes the screen area scroll to the bottom after a reset frame, and `onTerm` in `worker/src/dashboard/main.ts` does exactly that (`pin` is true for a reset step, then `scrollTop = scrollHeight`). For a tall terminal with a short conversation, the bottom of the screen area is the blank run plus the input box, so the conversation is scrolled out of view. The agent, the relay and the `term` frames are correct: the agent's `TermWatcher` sends `t54`'s full first paint (seq 1, reset, 200×120, 6620 bytes) with the conversation in it.

## Proposed Solution

After a reset frame, and while the owner keeps following the screen, the dashboard scrolls the screen area to a position computed from the screen's rows instead of always to the bottom: when the bottom of the screen is reached through a long blank run (at least 4 consecutive blank rows) and the last conversation row above that run would be out of view at the bottom position, the screen area is scrolled so that row is the last row in view. Otherwise the behaviour stays as today (scrolled to the bottom). The decision is a pure function over the screen's visible rows and the number of rows the panel shows, tested with a fixture taken from `t54`'s first paint. Only the dashboard changes; terminal size, the agent and the protocol stay as they are.

## Non-Goals

- Changing the size a created session's terminal gets (`hc run --bg` gives 200×120): it would change how the terminal looks on the computer itself.
- The reading view (`閱讀`): it keeps its current bottom pinning; collapsing long blank runs there is a separate change if wanted.
- Collapsing or hiding blank rows in the emulator itself: xterm.js draws the terminal's own grid and the answer card and mouse mapping depend on that grid.

## Success Criteria

- Opening `t54` (or any session whose screen has the `t54` shape) shows the last conversation row without scrolling; verified by a unit test with the `t54` rows fixture and by opening `t54` in the dashboard.
- A session whose conversation fills the screen (no blank run of 4 or more rows above the bottom block) still opens scrolled to the bottom; verified by unit tests.
- While the owner has not scrolled away, the screen area follows new output with the same rule; once the owner scrolls away it stays where the owner left it, and scrolling back to the followed position resumes following.
- `npm test` in `worker/` passes.

## Impact

- Affected specs: session-dashboard (requirement "Live screen while a session is open")
- Affected code:
  - Modified: worker/src/dashboard/model.ts, worker/src/dashboard/main.ts, worker/test/screen.test.ts
  - New: worker/test/fixtures/screen-short-conversation.txt
  - Removed: none
