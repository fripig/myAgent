## ADDED Requirements

### Requirement: Single-space page

When the page URL carries a `space` query parameter that is not blank after trimming, the dashboard SHALL act as the page of that space: the session list, the sessions-needing-input list and the report inbox SHALL hold only rows whose workspace (as derived for workspace grouping) equals the trimmed value, on every host, and selecting, acting on, reading, closing and reporting on those sessions SHALL work as on the main page. The header SHALL show the space name and a link `全部` to `/`, and the document title SHALL be the space name, ` · `, and the page's original title. While at least one host is online and the space has at least one row, a "＋" beside the space name SHALL open the form of "Create a session from a workspace group" for that space's workspace group, with the same host choice, 目錄 prefill and `create` command whatever grouping the space page uses. When the space has no row, the list area SHALL show `沒有 <space> 的 session` and no "＋". Host online and offline states SHALL still be shown for every host. A `host` and `address` in the same URL SHALL open that session once its host lists it, as on the main page, and the URL SHALL then be replaced with `/?space=<space>` (encoded) instead of `/`.

#### Scenario: Only the space's sessions

- **WHEN** hosts `macbook` and `macmini` list `myAgent / 1` (`t6s`, macbook), `myAgent / 1` (`t12`, macmini) and `newssite / 2` (`t4c`, macbook), and the page is opened at `/?space=myAgent`
- **THEN** the list shows `t6s` and `t12`, grouped by host, and not `t4c`; the header reads `myAgent` with a `全部` link; the title starts with `myAgent · `

#### Scenario: Needs input and reports stay in the space

- **WHEN** on `/?space=myAgent`, session `t4c` in workspace `newssite` is blocked and carries a `review` report
- **THEN** neither the sessions-needing-input list nor the report inbox shows `t4c`

#### Scenario: Create from the space header

- **WHEN** on `/?space=myAgent` grouped by host, only `macbook` is online and the space holds `t6s` on `macbook`, and the owner presses "＋", types `fix` and presses 建立
- **THEN** the page sends `{ "action": "create", "host": "macbook", "target": "t6s", "text": "fix" }`

#### Scenario: Unknown space

- **WHEN** the page is opened at `/?space=nothing-here` and no row has that workspace
- **THEN** the list area shows `沒有 nothing-here 的 session` and no "＋"

#### Scenario: Notification link on a space page

- **WHEN** the page is opened at `/?space=myAgent&host=macbook&address=t6s` and `macbook` lists `t6s`
- **THEN** session `t6s` is selected and the URL becomes `/?space=myAgent`

##### Example: space from the URL

| Query string | Page |
| --- | --- |
| (none) | main page |
| `?space=` | main page |
| `?space=%20%20` | main page |
| `?space=myAgent` | space `myAgent` |
| `?space=pts%20news%20site` | space `pts news site` |
| `?space=%20myAgent%20` | space `myAgent` |
| `?host=macbook&address=t6s` | main page |

### Requirement: Open a space in its own tab

While the main page's list is grouped by workspace, each workspace group header SHALL show a "↗" link, labelled `在新分頁開啟 <group> space` for assistive technology, whose target is `/?space=` followed by the group key encoded with `encodeURIComponent`, opening in a new browsing context with `rel="noopener"`. It SHALL NOT be shown under host or status grouping or on a space page. Activating it SHALL NOT collapse or expand the group.

#### Scenario: Link on a workspace group

- **WHEN** the main page is grouped by workspace and shows group `pts news site`
- **THEN** its header has a "↗" link to `/?space=pts%20news%20site` that opens in a new tab

#### Scenario: No link under host grouping

- **WHEN** the main page is grouped by host
- **THEN** no group header shows a "↗" link

## MODIFIED Requirements

### Requirement: List preferences remembered per browser

The dashboard SHALL store the grouping, sort, status filter, host filter, hide-idle choices and collapsed groups in the browser's `localStorage` as JSON with `"v": 1`, under the key `csr.listPrefs` on the main page and under `csr.listPrefs.space:<space>` (the space name as shown, not encoded) on the page of a space, SHALL restore them from the same key when the page loads, SHALL NOT read or write another page's key, and SHALL NOT store the search text. A missing or invalid stored field SHALL fall back to its default (workspace grouping on the main page and host grouping on a space page, name sort, no status or host filter, hide-idle off, no collapsed groups) without discarding the valid fields. Collapsed groups SHALL be stored as strings `<grouping>:<group key>`; entries that are not strings or do not start with `host:`, `workspace:` or `status:` followed by at least one character SHALL be dropped, and at most the first 200 entries SHALL be kept. Failure to read or write `localStorage` SHALL NOT break the page.

#### Scenario: Choice survives reload

- **WHEN** the owner groups by status, sorts by turn, types `news`, and reloads the page
- **THEN** the list is grouped by status and sorted by turn, and the search box is empty

#### Scenario: Space page keeps its own choices

- **WHEN** the main page is grouped by workspace, and on `/?space=myAgent` the owner groups by status and reloads both pages
- **THEN** the space page is grouped by status, the main page is still grouped by workspace, and `localStorage` holds both `csr.listPrefs` and `csr.listPrefs.space:myAgent`

##### Example: stored value parsing

| Stored text | Restored groupBy | Restored sortBy | Restored hideIdle | Restored collapsed |
| ----------- | ---------------- | --------------- | ----------------- | ------------------ |
| (absent) | workspace | name | false | (none) |
| `not json` | workspace | name | false | (none) |
| `{"v":1,"groupBy":"status","sortBy":"bogus","hideIdle":true}` | status | name | true | (none) |
| `{"v":1,"groupBy":"host","sortBy":"turn","statuses":["done",7],"hosts":["macmini"],"hideIdle":"yes"}` | host | turn | false | (none) |
| `{"v":1,"collapsed":["workspace:newssite",3,"bogus:x","host:","status:done"]}` | workspace | name | false | `workspace:newssite`, `status:done` |

##### Example: space page defaults

| Page | Key | Stored text | Restored groupBy |
| --- | --- | --- | --- |
| main | `csr.listPrefs` | (absent) | workspace |
| space `myAgent` | `csr.listPrefs.space:myAgent` | (absent) | host |
| space `myAgent` | `csr.listPrefs.space:myAgent` | `not json` | host |
| space `myAgent` | `csr.listPrefs.space:myAgent` | `{"v":1,"groupBy":"status"}` | status |
| space `pts news site` | `csr.listPrefs.space:pts news site` | (absent) | host |
