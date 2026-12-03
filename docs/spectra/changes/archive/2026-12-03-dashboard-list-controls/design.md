## Context

`view(m)` in worker/src/dashboard/model.ts turns the hub-fed model into a `View` of `needsInput` rows plus host groups sorted by label. `render()` in worker/src/dashboard/main.ts draws those groups; offline is shown on the host group header. Each `Row` carries only host, address, label, status, statusMsg and online. Terminals already carry `where`, `cwd` and `turn`. Pure model logic is tested with `node --test` (worker/test/grouping.test.ts); the page has no build-time framework.

## Goals / Non-Goals

**Goals:**

- Group the session list by host, workspace or status, default workspace.
- Filter by text, status set, host set and a hide-idle switch; sort by name, status or turn.
- Keep blocked sessions always visible through the pinned "Needs input" group.
- Keep host offline state visible in every grouping.
- Remember the owner's choices per browser.

**Non-Goals:**

- No server-side or hub change, no new frame fields, no change to the host agent.
- No collapsing or reordering groups by hand, no saved named views.
- No shortening of a row's label to its tab part under workspace grouping; the full Herdr label stays.
- No persistence of the search text.

## Decisions

### Grouping, filtering and sorting live in `view()` as pure options

`view(m, opts)` takes a `ListOptions` object and returns already-filtered, grouped and sorted data, so every rule is testable with `node --test` without a DOM. Rendering stays a straight mapping. Alternative considered: filter in `render()` over DOM rows — rejected because it cannot be unit-tested and duplicates logic for counts.

### Workspace key is the `where` text before the first " / "

`workspaceOf(t)` returns the trimmed text of `where` before the first ` / ` (the whole `where` when it has no separator); without `where` it falls back to `name`, then to the last `cwd` segment, then to the address — the same fallback chain as `terminalLabel`. Sessions with the same workspace on different hosts share one group; rows show their host in the sub-line whenever grouping is not by host. Alternative: key by host plus workspace — rejected; with two hosts it adds headers without helping the owner find a session.

### Status rank is blocked, working, idle, done, then everything else

One `STATUS_RANK` order drives status grouping order and status sort. Unknown or empty statuses rank last and group under their own value (empty shown as `?`).

### Filters combine with AND; an empty multi-select means "all"

An empty status or host selection does not filter. Text matching is case-insensitive substring over label, `cwd`, address and host after trimming the query; an empty query does not filter. Hide-idle removes `idle` and `done`.

### "Needs input" ignores filters and sort

The pinned group is computed from all claude-code terminals, as today, so a blocked session cannot be hidden by a forgotten filter.

### Offline is shown on a host status line and on rows

Because workspace and status groups mix hosts, an always-visible host status line lists every known host with its online state, and each row of an offline host carries the existing stale styling with its input controls disabled. Under host grouping the group header keeps its offline label too, and an offline host's group is shown even when the filters leave it empty.

### Preferences persist in `localStorage` under one versioned key

Key `csr.listPrefs`, value JSON `{ "v": 1, "groupBy", "sortBy", "statuses", "hosts", "hideIdle" }`. `parsePrefs(text)` validates each field separately and falls back to the default for any missing or invalid field; unparsable JSON yields all defaults. Storage errors (private mode, quota) are ignored silently and the page keeps working with in-memory choices.

## Implementation Contract

**Behavior.** Above the list the page shows: a search box; a grouping select (主機／Workspace／狀態); a sort select (名稱／狀態／Turn); a filter section with status checkboxes (blocked, working, idle, done), one checkbox per known host, and a 隱藏閒置 switch; a line "顯示 n / m" counting claude-code sessions shown versus total; a 清除篩選 button, enabled only while any filter (query, status, host, hide-idle) is active, that resets those four but keeps grouping and sort. A host status line shows each host with 在線 or 離線. When filters leave no rows, the list area shows 沒有符合條件的 session.

**Interface.**

- `type GroupBy = "host" | "workspace" | "status"`, `type SortBy = "name" | "status" | "turn"`.
- `interface ListOptions { groupBy: GroupBy; sortBy: SortBy; query: string; statuses: string[]; hosts: string[]; hideIdle: boolean }`, `DEFAULT_OPTIONS = { groupBy: "workspace", sortBy: "name", query: "", statuses: [], hosts: [], hideIdle: false }`.
- `Row` gains `cwd: string`, `turn: number`, `workspace: string`.
- `View` becomes `{ needsInput: Row[]; groups: Group[]; hostStates: { host: string; online: boolean }[]; shown: number; total: number }` with `Group { key: string; title: string; online?: boolean; rows: Row[] }` (`online` set only for host grouping). `view(m, opts = DEFAULT_OPTIONS)`.
- `workspaceOf(t)`, `parsePrefs(text: string | null): Omit<ListOptions, "query">`, `serializePrefs(o: ListOptions): string`, `filtersActive(o): boolean` exported from model.ts.
- Group order: host and workspace keys A→Z (`localeCompare`), status groups by `STATUS_RANK`. Row ties break by label then host then address.

**Failure modes.** Invalid stored preferences fall back per field; a stored host that is no longer reported stays selected but matches nothing until cleared, and still appears in the host filter so it can be unchecked. `localStorage` exceptions are caught and ignored.

**Acceptance.** `cd worker && npm test` passes including new tests in worker/test/list-controls.test.ts named after the spec scenarios; `npm run typecheck` passes; on the deployed page the owner sees the controls and the choices survive a reload.

**Scope.** In: model.ts, main.ts, index.html, style.css, tests, README line. Out: hub, agent, protocol, Access.

## Risks / Trade-offs

- [A remembered filter hides a session the owner is looking for] → the "顯示 n / m" count and the enabled 清除篩選 button make an active filter obvious; blocked sessions stay pinned regardless.
- [Control bar takes vertical space on a phone] → the status/host/hide-idle filters sit in a collapsible section; only search, grouping and sort are always shown.
- [Re-rendering on every keystroke with ~30 rows] → estimated negligible (30 rows measured from `hc ls`); not optimized further.
