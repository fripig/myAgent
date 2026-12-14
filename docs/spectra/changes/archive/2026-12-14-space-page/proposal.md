## Why

The dashboard lists every session of every workspace on one page. When the owner works on one project for a while, the other workspaces crowd the list, and changing the grouping or filters to focus on one project also changes the main page. The owner wants to open one Herdr workspace ("space") as its own browser tab that can be bookmarked and kept open beside the main page.

## What Changes

- A space page: the dashboard at `/?space=<workspace name>` shows only the sessions whose workspace (as the list already derives it) equals that name, on every host, with the same panel and actions as the main page. Its header shows the space name and a link back to the main page, and the browser tab title starts with the space name.
- On the space page the list is grouped by host by default, and a "＋" beside the space name opens the existing create form for that workspace.
- The needs-input list and the report inbox on the space page hold only that space's sessions.
- Each space page keeps its own list preferences (grouping, sort, filters, collapsed groups) in `localStorage` under `csr.listPrefs.space:<name>`; the main page keeps `csr.listPrefs`. Neither reads or writes the other's.
- While the main page is grouped by workspace, each workspace group header gets a "↗" link that opens that workspace's space page in a new tab.
- A notification link (`/?host=…&address=…`) keeps working; opening a session from the URL on a space page keeps the `space` parameter.

## Non-Goals

- No change to the Worker, the Hub, the agent or the message protocol: the page filters what it already receives.
- No several-screens-at-once view of a space.
- No separate installable app or manifest per space; on an installed home-screen app the "↗" link opens wherever the platform opens new tabs.
- Spaces are matched by workspace name only; two different directories with the same workspace name on different hosts stay one space, as they are one group today.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `session-dashboard`: adds the space page and the "↗" link on workspace group headers; list preferences are stored per page (main page or one space).

## Impact

- Affected specs: session-dashboard
- Affected code: worker/src/dashboard/model.ts (space filter, per-space preferences key and defaults), worker/src/dashboard/main.ts (space mode, header, "↗" link, create from the space header, URL handling), worker/public/index.html and worker/public/style.css (space header), worker/test (new tests), demo/check.mjs (space page check)
