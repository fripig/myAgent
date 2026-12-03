## Why

With about 28 sessions in a dozen workspaces the list is long on a phone even after grouping and filtering. The owner asked for collapsible groups so that workspaces they are not following stay out of the way.

## What Changes

- Each group header (workspace, host or status grouping) becomes a toggle: tapping it collapses or expands that group. A collapsed header keeps its title and count and adds how many of its sessions are `working` or `blocked`.
- The control bar gains 全部收合 and 全部展開, acting on the groups of the current grouping.
- Collapsed groups are remembered per browser in the existing `csr.listPrefs` value, keyed by grouping and group key, so a reload keeps them; a group not seen before starts expanded.
- While the search box has text, every group is shown expanded; clearing the search restores the remembered state.
- The pinned "需要輸入" group is never collapsible.

## Non-Goals (optional)

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `session-dashboard`: a new requirement for collapsing groups, and "List preferences remembered per browser" also stores the collapsed groups.

## Impact

- Affected specs: `session-dashboard`.
- Affected code: worker/src/dashboard/model.ts (`ListOptions.collapsed`, `Group.collapsed`, collapse helpers, preference parsing), worker/src/dashboard/main.ts, worker/public/index.html, worker/public/style.css, worker/test/collapse.test.ts plus the four test-registration files (worker/package.json, worker/vitest.config.ts, worker/tsconfig.json, worker/tsconfig.dashboard.json), README.md.
- No agent, hub or protocol change; only a Worker deploy.
