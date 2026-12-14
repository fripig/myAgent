## Context

The dashboard (`worker/src/dashboard/main.ts`) keeps one `Model` of every host's terminals and renders it through `view(model, opts)` in `worker/src/dashboard/model.ts`, which derives each row's `workspace` with `workspaceOf` and groups rows by host, workspace or status. List options are parsed from `localStorage` key `csr.listPrefs` by `parsePrefs` and written by `serializePrefs`; the default grouping is workspace. The "＋" on a workspace group header opens the create form, whose host choice and 目錄 prefill (`createHostChoice`, `creatingGroup`) come from the workspace group in the current view. A URL `/?host=…&address=…` (from a push notification) opens that session once its host lists it, then the page replaces the URL with the bare path. The Worker serves the same `index.html` and rewrites only the header `<h1>` and `<title>` with the configured app name.

## Goals / Non-Goals

**Goals:**

- `/?space=<name>` shows only that workspace's sessions, on every host, with the full panel and actions.
- Space pages and the main page keep separate list preferences.
- A "↗" link on each workspace group header opens the space page in a new tab.

**Non-Goals:**

- Worker, Hub, agent or protocol changes.
- A multi-screen view, a per-space manifest, or matching spaces by anything other than the workspace name.

## Decisions

### Filter the model, not the view

The page computes a space model, `spaceModel(model, space)`, that keeps every host's online state and launchers but only the terminals whose `workspaceOf` equals the space name, and passes it everywhere the page currently passes `model` for listing: `view`, `reportInbox`, `findRow` for selection and the URL open request, and `createHostChoice`. On the main page the function is not called and the full model is used. Filtering once at the model keeps the needs-input list, the report inbox, counts, host filter and create form consistent without each learning about spaces.

Alternative considered: a `space` field in `ListOptions` applied inside `view`. Rejected because the report inbox, `findRow` and the create form read the model, not the view, and would each need the same filter.

### Per-page preferences key and default grouping

`prefsKey(space)` returns `csr.listPrefs` for the main page and `csr.listPrefs.space:<name>` for a space page. `parsePrefs(text, defaultOptions)` takes the defaults to fall back to: `DEFAULT_OPTIONS` on the main page, and `DEFAULT_OPTIONS` with `groupBy: "host"` on a space page. The stored format (`"v": 1`, same fields and checks) is unchanged, so the main page's stored value keeps parsing exactly as before.

Alternative considered: one stored object holding every page's options. Rejected because two tabs writing the same key would overwrite each other's choices.

### Create from the space header

The space header shows a "＋" while at least one host is online and the space has at least one row. It opens the existing create form with the space name as the group key; the form finds its group in `view(spaceModel, { ...opts, groupBy: "workspace" })` instead of the current view, so the host choice, 目錄 prefill and `create` command are the same as from the main page's workspace group, whatever grouping the space page uses. With no row in the space there is no directory to start from, so the "＋" is hidden. Workspace groups on a space page (when the owner switches to workspace grouping) show no "＋" of their own, so the header "＋" is the only one.

### URL handling

The space name is read once at load from the `space` query parameter (trimmed; blank means the main page). Opening a session from `host`/`address` on a space page replaces the URL with `/?space=<name>` instead of the bare path, so a reload stays on the space page. The "↗" link is a plain `<a href="/?space=<encoded name>" target="_blank" rel="noopener">`, so it can also be copied or bookmarked.

## Implementation Contract

- Behavior: on `/?space=myAgent` the list, needs-input list and report inbox hold only rows whose workspace is `myAgent` on every host; the header reads `myAgent` with a link 全部 to `/`; `document.title` is `myAgent · <the page's original title>`; grouping defaults to host; choices persist under `csr.listPrefs.space:myAgent` only; the main page under workspace grouping shows "↗" on each workspace group header linking to `/?space=<encodeURIComponent(key)>` in a new tab.
- Interface: in `worker/src/dashboard/model.ts`: `export function spaceFromQuery(search: string): string | null`, `export function spaceModel(m: Model, space: string): Model`, `export function prefsKey(space: string | null): string`, `export function spaceUrl(space: string): string`, and `parsePrefs(text: string | null, defaultOptions?: ListOptions)` (default argument keeps today's callers unchanged). `main.ts` keeps one `space: string | null` set at load and a `listed()` helper returning `space ? spaceModel(model, space) : model`.
- Failure modes: a space name that matches no row shows the existing empty-list area with the text `沒有 <name> 的 session` and no "＋"; a `localStorage` failure behaves as today (defaults in memory). No error is sent to the hub.
- Acceptance: unit tests in `worker/test/` for `spaceFromQuery`, `spaceModel`, `prefsKey`, `spaceUrl` and `parsePrefs` with space defaults, covering the spec examples; `npm test` and `npm run typecheck` in `worker/` pass; `demo/run.sh check` gains space-page checks (filtered list, "↗" href, separate preferences) and passes at every width.
- Scope: in scope are the dashboard page, its markup and style, tests and the demo check. Out of scope: the Worker's HTML rewriting, the service worker and notifications' URL format, the agent, the hub.

## Risks / Trade-offs

- [Workspace names can change when a Herdr tab is renamed] → The space page then shows no sessions under the old name; the owner reopens it from the main page's "↗".
- [Installed home-screen app] → `target="_blank"` may open the system browser instead of a new app window; the main page still works, and the space URL can be added to the home screen separately.
- [Main page and space page both open on the same session] → Each tab sends its own `watch`; the agent already serves several watchers, so no new limit applies.
