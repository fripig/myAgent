## Why

The owner now runs about 28 Claude Code sessions across two hosts (25 on the MacBook alone, counted from `hc ls` on 2026-12-03), and the single host-grouped, name-sorted list makes a given session slow to find on a phone. The owner asked for grouping, filtering and sorting of the session list.

## What Changes

- The session list gains a control bar with three switchable groupings: by host, by Herdr workspace (the part of `where` before the first ` / `), and by status. Workspace is the default.
- Filters: a text search (matching label, `cwd`, address and host), a multi-select status filter (blocked, working, idle, done), a multi-select host filter, and a "hide idle" switch that hides `idle` and `done` sessions. Filters combine with AND.
- Sorting inside each group: name A→Z, status (blocked → working → idle → done → other), or turn count high → low.
- The page shows how many sessions are shown out of the total and offers one button to clear every filter.
- Grouping, sort, status filter, host filter and the hide-idle switch persist in the browser's `localStorage`; the search text does not.
- The "Needs input" group stays pinned on top and ignores filters and sort, so a blocked session is never hidden.
- Host online/offline state stays visible in every grouping: a host status line lists each known host, and rows of an offline host are marked stale with input controls disabled.

## Non-Goals (optional)

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `session-dashboard`: the list is grouped by a selectable key (default workspace) instead of always by host; new requirements for filtering, sorting and persisted list preferences; offline state is shown per host line and per row rather than only on a host group header.

## Impact

- Affected specs: `session-dashboard`.
- Affected code: worker/src/dashboard/model.ts (view options, workspace key, filter, sort, preference parsing), worker/src/dashboard/main.ts (control bar rendering and wiring), worker/public/index.html, worker/public/style.css, worker/test/grouping.test.ts and a new worker/test/list-controls.test.ts, worker/package.json test script, README.md.
- No change to the hub, the host agent or `shared/protocol.ts`; all data needed (`where`, `cwd`, `status`, `turn`) already arrives in snapshot and status frames.
