## ADDED Requirements

### Requirement: Session report on rows and the panel

When a listed terminal carries `report`, its session row SHALL show one more line holding a posting label — `已貼` when `report.postedUrl` is set (an empty string included, which means the agent posted it but the CLI printed no URL) or `post` is `posted`, `待確認` when `post` is `review` without `postedUrl`, `未貼` when `post` is `none` — followed by `summary` clamped to two visual lines and the age of `report.at` computed as for recaps. The session panel SHALL show the whole report: `#<issue>` (when not `null`), summary, and the commits, verification, blockers and decisions lists when non-empty, plus a link to `postedUrl` opening in a new tab with `rel="noopener"` when it starts with `https://`. When a terminal carries `reportInvalid` instead, its row and panel SHALL show `回報格式錯誤` with that age. Every report string SHALL be inserted as text, never parsed as HTML. The report SHALL NOT change the row's label, status, grouping, sorting or filtering.

#### Scenario: Review report on the row

- **WHEN** `macbook` reports `t4w` with `report` `{ post: "review", summary: "p95 從 820 ms 降到 310 ms", at: <now − 5 min> }`
- **THEN** the row for `t4w` shows `待確認`, `p95 從 820 ms 降到 310 ms` and `5 分鐘前`

#### Scenario: Markup in a report is text

- **WHEN** a report's summary is `<img src=x onerror=alert(1)>`
- **THEN** the row and panel show those characters and no image element is created

##### Example: posting label

| post | postedUrl | Label |
| ---- | --------- | ----- |
| `posted` | `https://github.com/o/r/issues/12#issuecomment-1` | `已貼` |
| `review` | — | `待確認` |
| `review` | `https://…` (posted from the dashboard) | `已貼` |
| `posted` | — (its `url` was not https, so the agent dropped it) | `已貼` |
| `review` | `""` (the agent posted it; the CLI printed no URL) | `已貼` |
| `none` | — | `未貼` |

### Requirement: Report inbox

The dashboard SHALL show, directly below the "Needs input" group and above the host groups, a group titled `待處理回報` listing every listed terminal whose `report` either has `post` `review` with no `postedUrl`, or has non-empty `decisions` and an `id` not recorded in this browser as answered. Each entry SHALL show host, label and summary, and tapping it SHALL select that terminal. The group SHALL be hidden when empty and SHALL update when a snapshot or `status` frame arrives. Answered report ids SHALL be kept in this browser's `localStorage`, at most the latest 200.

#### Scenario: Review report enters the inbox

- **WHEN** `macmini` `t6` carries a report with `post` `review` and no `postedUrl`
- **THEN** `t6` appears under `待處理回報` with `macmini`, its label and summary

#### Scenario: Posted report leaves the inbox

- **WHEN** the next snapshot gives that report a `postedUrl` and it has no decisions
- **THEN** `t6` is no longer listed under `待處理回報`

### Requirement: Answer a report decision

In the panel, each decision SHALL show its question and one button per option. Pressing an option SHALL send `send` to the terminal's host with `target` the terminal and `text` `<question> → <option>`, cut to the `send` text limit, show the outcome as other input actions do, and on `ok: true` record the report id as answered in this browser.

#### Scenario: Pick an option

- **WHEN** `macbook` `t4w`'s report has decision `要不要加記住我？` with options `要` and `不要`, and the owner presses `要`
- **THEN** the page sends `{ "type": "cmd", "host": "macbook", "action": "send", "target": "t4w", "text": "要不要加記住我？ → 要" }`, and after `ok: true` the report counts as answered

### Requirement: Post a report from the dashboard

The panel and the inbox entry SHALL show a 「貼到 issue」 button when the report's `issue` is not `null`, `post` is `review`, and there is no `postedUrl`. Pressing it SHALL send `{ "action": "post-report", "host", "target", "text": <report.id> }`, show `貼出中…` and disable the button until the result arrives. On `ok: true` it SHALL show the returned URL as a link; on failure or timeout it SHALL show the error code (and `detail` when present) and enable the button again.

#### Scenario: Post a review report

- **WHEN** the owner presses 「貼到 issue」 on `macbook` `t4w` whose report id is `41c4077e-0bfa-4794-b191-424c06fb41b1`
- **THEN** the page sends `{ "type": "cmd", "host": "macbook", "action": "post-report", "target": "t4w", "text": "41c4077e-0bfa-4794-b191-424c06fb41b1" }` and shows `貼出中…`

#### Scenario: Report replaced before posting

- **WHEN** the result is `{ ok: false, error: "report_changed" }`
- **THEN** the panel shows `report_changed` and the button is enabled again

### Requirement: Hand off a report's issue

The panel SHALL show a 「接手」 button when the selected terminal's report has a non-null `issue`. Pressing it SHALL show a host select listing every online host (A→Z) with the terminal's host preselected, a 目錄 field prefilled with the terminal's `dir` shown only while the chosen host is not the terminal's host, and a 開始 button. When the report has `post` `review` and no `postedUrl`, it SHALL also show `這份回報還沒貼到 issue，下一手看不到。` next to the 「貼到 issue」 button, and 開始 SHALL stay enabled. 開始 SHALL send `create` to the chosen host with `text` `#<issue> 接手` and `issue` `<issue>`, and with `target` the terminal when the chosen host is the terminal's host, otherwise `cwd` the trimmed 目錄 value and no `target`; it SHALL be disabled while that field is empty after trimming or the chosen host is offline. It SHALL show `建立中…` until the result arrives, select the session at `data.address` on the chosen host on `ok: true`, and show the error code otherwise.

#### Scenario: Hand off to another host

- **WHEN** `macbook` `t4w` (dir `/Users/x/git/myAgent`) has a report for issue `12` posted, `macmini` is online, the owner presses 「接手」, picks `macmini`, presses 開始, and the result is `{ ok: true, data: { address: "t9a" } }`
- **THEN** the page sent `{ "type": "cmd", "host": "macmini", "action": "create", "cwd": "/Users/x/git/myAgent", "text": "#12 接手", "issue": 12 }` and selects `macmini` `t9a`

#### Scenario: Unposted report reminder

- **WHEN** the owner presses 「接手」 on a terminal whose report has `post` `review` and no `postedUrl`
- **THEN** the panel shows `這份回報還沒貼到 issue，下一手看不到。` and 開始 is enabled

#### Scenario: No issue, no hand-off

- **WHEN** the selected terminal's report has `issue` `null`
- **THEN** no 「接手」 button is shown
