## Context

`view(m, opts)` in worker/src/dashboard/model.ts returns filtered, grouped, sorted `groups`; `render()` in worker/src/dashboard/main.ts rebuilds every group header and list on each frame. List choices live in `ListOptions` and persist through `parsePrefs` / `serializePrefs` under `csr.listPrefs` (`"v": 1`), each field falling back to its default on its own.

## Goals / Non-Goals

**Goals:**

- Collapse and expand any group, one at a time or all at once, remembered per browser.
- Never hide a search hit or a session needing input behind a collapsed header.

**Non-Goals:**

- Collapsing the "需要輸入" group.
- Syncing collapsed state across browsers or devices.
- Animations.

## Decisions

### Collapsed state is part of ListOptions and computed by view()

`ListOptions` gains `collapsed: string[]` holding `"<groupBy>:<group key>"` entries, and each `Group` gains `collapsed: boolean`, which `view()` sets to `false` for every group while `opts.query.trim()` is not empty. Keeping the rule in `view()` makes it testable with `node --test`, like the other list rules. Alternative: a separate `localStorage` key and DOM-only state — rejected because it splits the preference parsing and is untestable.

### Keys include the grouping

`"workspace:newssite"` and `"host:macbook"` are different entries, so collapsing a workspace does not collapse a same-named host or status group.

### Stored in csr.listPrefs, bounded

`serializePrefs` writes `collapsed`; `parsePrefs` keeps only string entries matching `^(host|workspace|status):.+` and at most the first 200 (estimate: about 12 workspaces, 2 hosts and 4 statuses exist today, so 200 is far above real use and only stops unbounded growth). Missing or invalid means `[]`. `clearFilters` keeps `collapsed`, and `filtersActive` ignores it.

### Helpers

`toggleCollapsed(o, key)`, `collapseAll(o, groups)` (adds the keys of the given groups for `o.groupBy`), `expandAll(o)` (removes every entry with the current grouping's prefix) and `groupSummary(g)` (`"· 5"`, or `"· 5（2 working、1 blocked）"` when any) are exported from model.ts.

## Implementation Contract

**Behavior.** Each group header is a button-like row with ▾ (expanded) or ▸ (collapsed); tapping the header toggles it, but tapping the "＋" or nothing else on it does not. A collapsed group shows only its header with `groupSummary`. The control bar shows 全部收合 and 全部展開 links next to the "顯示 n / m" count. With search text present, all groups render expanded and the toggles still change the stored state. The "需要輸入" group is unaffected. Choices persist across reloads.

**Interface.** `ListOptions.collapsed: string[]` (default `[]`), `Group.collapsed: boolean`, `collapseKey(groupBy, key): string`, `toggleCollapsed`, `collapseAll`, `expandAll`, `groupSummary` in model.ts; `parsePrefs` / `serializePrefs` handle `collapsed`.

**Failure modes.** Invalid stored entries are dropped individually; storage errors are already ignored.

**Acceptance.** `cd worker && npm run typecheck && npm test` with new tests in worker/test/collapse.test.ts named after the spec scenarios; local `wrangler dev` check with fake agents; owner check on the phone after deploy.

**Scope.** In: model.ts, main.ts, index.html, style.css, tests, README. Out: agent, hub, protocol.

## Risks / Trade-offs

- [A collapsed group hides a session that starts working] → the collapsed header shows working and blocked counts, and blocked sessions also appear in "需要輸入".
- [Stale keys for workspaces that no longer exist accumulate] → capped at 200 entries; 全部展開 clears the current grouping's entries.
