## Why

The dashboard lists each Claude Code session by its Herdr name ("workspace / tab"), and its search only matches that label, the working folder, the address and the host. The name Claude Code itself gives a session (set with `claude -n` or `/rename`, or chosen by Claude Code from the conversation) never reaches the dashboard, so a session the owner knows as `daily-issue-report-history` (on macbook2) cannot be found there by that name.

## What Changes

- The host agent reads Claude Code's own session name from the session file it already opens for recaps (`<config folder>/sessions/<pid>.json`: fields `name` and `nameSource`) and sends it on the terminal as a new optional field `sessionName`, only when `nameSource` is `user` or `auto` (the `derived` names such as `newssite-34` are a folder name plus a random suffix and are left out).
- The session list shows `sessionName` first in the small line under each row's title (for example `macbook2 · daily-issue-report-history · t3`), and leaves it out when the title already contains it. The row title, grouping and sorting stay on the Herdr name.
- The session panel's meta line shows `sessionName` too.
- The list search also matches `sessionName`.
- Older agents send no `sessionName`; their rows look and search exactly as today. All three agents (macbook, macmini, macbook2) need the new agent code to send the name.

## Non-Goals

- Reading the name from the transcript (`custom-title` lines): the session file already holds the current name, and transcript lines may sit beyond the 4 MiB scan window.
- Renaming a session from the dashboard, or changing the Herdr tab name.
- Showing names for sessions that do not run inside Herdr: the agent only lists `hc ls` terminals.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `host-agent`: snapshots carry Claude Code's session name (`sessionName`) for Claude Code terminals.
- `session-dashboard`: the session list and panel show `sessionName`, and the list search matches it.

## Impact

- Affected specs: host-agent, session-dashboard
- Affected code:
  - shared/protocol.ts (new `Terminal.sessionName`, length limit)
  - agent/src/recap.ts (read `name` / `nameSource` from the session file)
  - agent/src/agent.ts (put the name on snapshot terminals)
  - agent/src/terminals.ts (keep `sessionName` when normalising records)
  - worker/src/dashboard/model.ts (row field, search)
  - worker/src/dashboard/main.ts (row small line, panel meta)
  - agent/test, worker/test (new tests)
- Deployment: Worker deploy plus an agent update on each of the three hosts; macbook2 is updated by the owner.
