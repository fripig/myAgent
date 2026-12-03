## MODIFIED Requirements

### Requirement: List preferences remembered per browser

The dashboard SHALL store the grouping, sort, status filter, host filter, hide-idle choices and collapsed groups in the browser's `localStorage` under the key `csr.listPrefs` as JSON with `"v": 1`, SHALL restore them when the page loads, and SHALL NOT store the search text. A missing or invalid stored field SHALL fall back to its default (workspace grouping, name sort, no status or host filter, hide-idle off, no collapsed groups) without discarding the valid fields. Collapsed groups SHALL be stored as strings `<grouping>:<group key>`; entries that are not strings or do not start with `host:`, `workspace:` or `status:` followed by at least one character SHALL be dropped, and at most the first 200 entries SHALL be kept. Failure to read or write `localStorage` SHALL NOT break the page.

#### Scenario: Choice survives reload

- **WHEN** the owner groups by status, sorts by turn, types `news`, and reloads the page
- **THEN** the list is grouped by status and sorted by turn, and the search box is empty

##### Example: stored value parsing

| Stored text | Restored groupBy | Restored sortBy | Restored hideIdle | Restored collapsed |
| ----------- | ---------------- | --------------- | ----------------- | ------------------ |
| (absent) | workspace | name | false | (none) |
| `not json` | workspace | name | false | (none) |
| `{"v":1,"groupBy":"status","sortBy":"bogus","hideIdle":true}` | status | name | true | (none) |
| `{"v":1,"groupBy":"host","sortBy":"turn","statuses":["done",7],"hosts":["macmini"],"hideIdle":"yes"}` | host | turn | false | (none) |
| `{"v":1,"collapsed":["workspace:newssite",3,"bogus:x","host:","status:done"]}` | workspace | name | false | `workspace:newssite`, `status:done` |

## ADDED Requirements

### Requirement: Collapse session groups

The dashboard SHALL let the owner collapse or expand each group of the session list by tapping its header, and SHALL offer 全部收合 and 全部展開 controls that collapse or expand every group of the current grouping. A collapsed group SHALL show only its header, with its title, its row count, and, when any of its rows has status `working` or `blocked`, those counts, in the form `· 5（2 working、1 blocked）`. A group's collapsed state SHALL be keyed by the current grouping and the group key, so the same name under another grouping is independent, and a group not collapsed before SHALL start expanded. While the search box contains text other than whitespace, every group SHALL be shown expanded, and the remembered state SHALL return when the search is cleared. The "需要輸入" group SHALL NOT be collapsible. Tapping the "＋" on a workspace header SHALL NOT toggle the group.

#### Scenario: Collapse one workspace

- **WHEN** the list is grouped by workspace, group `newssite` holds 5 sessions of which 2 are `working` and 1 is `blocked`, and the owner taps the `newssite` header
- **THEN** the `newssite` rows are hidden and its header reads `newssite · 5（2 working、1 blocked）`, while other groups stay expanded and the blocked session still appears in "需要輸入"

#### Scenario: Same name in another grouping

- **WHEN** the owner has collapsed a workspace group named `macbook` (stored as `workspace:macbook`) and switches to host grouping
- **THEN** the host group `macbook` is expanded

#### Scenario: Search expands everything

- **WHEN** group `newssite` is collapsed and the owner types `303` in the search box
- **THEN** the `newssite` group is shown expanded with its matching row, and after the search box is cleared it is collapsed again

#### Scenario: Collapse all and expand all

- **WHEN** the list is grouped by workspace with groups `myAgent`, `newssite` and `openab`, and the owner presses 全部收合
- **THEN** all three groups are collapsed; after 全部展開 all three are expanded, and collapsed entries of other groupings are kept
