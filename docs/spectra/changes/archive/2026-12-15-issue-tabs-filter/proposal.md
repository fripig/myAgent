## Why

The issue view lists only the owner's open assigned issues, grouped by board status, with no way to narrow a long list. The owner wants to see every open issue of the repository as well, and to find issues by text or label.

## What Changes

- The issue view gets two tabs, `指派給我` (the current list) and `全部 open` (every open issue of the repository, up to 100).
- A keyword field filters the shown issues by title or `#<id>`.
- Label chips, built from the labels of the loaded issues (board statuses excluded), filter the shown issues to those having any selected label.
- The `issues` command gains an optional `scope: "all"`; the hub forwards it, and the host agent then lists open issues without the assignee filter. Every issue in the reply gains `labels`, and the reply gains `scope`.
- A host agent that predates this change keeps working for `指派給我`; asking it for `全部 open` shows an error naming the agent as too old.

## Non-Goals

- No closed issues, no assignee display or assignee filter, no paging past 100 issues.
- No change to how issues are grouped by board status, how sessions are linked to issues, or how ▶ starts a session.
- Filters and the chosen tab are not saved across closing the view.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `issue-tracker`: tabs for assigned and all open issues; keyword and label filters.
- `host-agent`: `issues` takes `scope` and returns labels and scope.
- `relay-hub`: forwards `scope` for `issues`.

## Impact

- Affected specs: issue-tracker, host-agent, relay-hub
- Affected code: shared/protocol.ts, agent/src/issues.ts, agent/src/allowlist.ts, worker/src/hub.ts, worker/src/dashboard/issues.ts, worker/src/dashboard/main.ts, worker/public/index.html, worker/public/style.css, demo/mock-agent.mjs, demo/check.mjs, agent/test/issues.test.ts, worker/test/issues.test.ts, worker/test/hub.test.ts
- Rollout: deploy the Worker first (it handles agents with and without the new reply fields), then update the agent on macbook, macbook2 and macmini.
