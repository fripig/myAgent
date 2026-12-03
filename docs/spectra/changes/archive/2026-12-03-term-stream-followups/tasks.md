## 1. Page

- [x] 1.1 Reading view redraws reuse unchanged lines: a pure `model.ts` helper maps each new line to the index of an identical old line to reuse (same position, or the same lines shifted up by the number of history lines dropped at the top) or to none; the page keeps those DOM nodes and builds only the rest; `readLines` reads `--bg`/`--text` once per call. Verified by `worker/test/screen.test.ts` cases for an unchanged list (all reused in place), one appended line (all old reused, one new), a shift of 2 after the history limit (old 2..n reused for new 0..n-2) and a changed middle line (only that one rebuilt), plus `npm test` and `npm run typecheck` in `worker/`.
- [x] 1.2 The touch-tap decision is a pure `model.ts` helper: a tap that did not move sends a `left` press and release at the tapped cell only while mouse reporting is on and the reading view is off, and nothing otherwise. Verified by `worker/test/screen.test.ts` cases for reporting on, reporting off, reading view on and a moved touch.

## 2. Agent

- [x] 2.1 A lease that has not sent a frame yet sends nothing for a size change alone; its first frame carries `reset: true`, the latest size and the first output. Verified by a new `agent/test/watch.test.ts` case (size event 120×40 before any output, then output `hi`: exactly one frame, `seq` 1, `reset: true`, 120×40, data `hi`) and `npm test` in `agent/`.

## 3. Ship

- [x] 3.1 [after: 1.1, 1.2, 2.1] Redeploy the Worker (pages answer 302 without credentials), copy `agent/src/watch.ts` to the macmini, restart both agents (log shows "connected to hub"), and the owner checks on the phone that the reading view stays smooth while output streams.

<!-- 2026-12-03 07:13Z: agent part of 3.1 done (watch.ts copied to macmini, checksum match; both agents restarted, "connected to hub" 07:13:56Z). Worker deploy held by the owner until dashboard-answer-card (same files, other session, unfinished) is done; deploy both together, then the phone check. Deployed together with dashboard-answer-card: Worker 1b2e2cf0 (app.js 363.4 KB), /, /app.js, /ws answer 302; owner phone check confirmed 2026-12-03. -->
