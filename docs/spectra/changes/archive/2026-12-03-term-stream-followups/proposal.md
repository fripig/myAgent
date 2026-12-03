## Why

The verify and review of the archived change `term-xterm-stream` left three small items. The reading view rebuilds every line of up to ~1,000 lines of history on each redraw (at most every 250 ms while output streams) and reads two CSS variables per reverse-video cell, so a phone can stutter while it is open. A `size` event that arrives before a new watch stream's first output makes the agent send a first frame with empty data, while the existing host-agent requirement "Screen watch streams the terminal" says the first frame begins with the stream's first paint. The touch-tap path is the one mouse path whose reading-view guard has no test.

## What Changes

- Reading view: the screen reads the theme colours once per redraw instead of once per reverse-video cell, and the page reuses the DOM node of every line whose text and styles did not change (also when the history has shifted up because the scrollback limit dropped its oldest lines), so a redraw only creates nodes for new or changed lines. The choice of which old line to reuse is a pure helper in `worker/src/dashboard/model.ts`.
- Agent: while a lease has sent no frame yet (`seq` 0), a size change with no output sends nothing; the first frame then carries the current size together with the first paint and `reset: true`.
- The touch-tap decision (moved or not, reporting, reading view) becomes a pure helper with a test for "No mouse in the reading view".

## Non-Goals

- Rendering the reading view incrementally from xterm.js events, or virtualising long history: measured need first.
- Any change to frame format, limits or specs.

## Impact

- Affected specs: none (the agent fix brings code in line with the existing "Screen watch streams the terminal" requirement)
- Affected code:
  - New: (none)
  - Modified: worker/src/dashboard/model.ts, worker/src/dashboard/main.ts, worker/src/dashboard/screen.ts, worker/test/screen.test.ts, agent/src/watch.ts, agent/test/watch.test.ts
  - Removed: (none)
- Compatibility: no capability-level observable behavior changes; both agents need the updated `agent/src/watch.ts` copied and restarted, and the Worker is redeployed
