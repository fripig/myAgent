## MODIFIED Requirements

### Requirement: Start a session for an issue

When more than one host is online, the issue view SHALL show a host select listing every online host (A→Z) with the view's host preselected; when the view's host is offline it SHALL preselect the first listed host. When the chosen host is not the view's host, the view SHALL show a 目錄 field (also when the host select is not shown) prefilled, each time it becomes shown, with the loaded issue list's `root` (or, when it was shown before the list loaded, with that `root` once the list arrives while the field is still empty), and every ▶ SHALL be disabled while that field is empty after trimming or no issue list is loaded. Pressing ▶ on an issue SHALL send `create` to the chosen host with `text` set to `#<id> <title>` (when longer than 64 characters, its first 63 characters followed by `…`) and `issue` set to the id, and with `target` set to the session the view was opened from when the chosen host is the view's host, otherwise `cwd` set to the trimmed 目錄 value and no `target`. It SHALL show `建立中…` and disable every ▶ in the view until the result arrives. On `ok: true` it SHALL select the session at `data.address` on the chosen host. On failure or timeout it SHALL keep the view open and show the error code. ▶ SHALL be disabled while the chosen host is offline or no host is online.

#### Scenario: Start for an issue

- **WHEN** the view was opened from `macbook` `t4w`, `macbook` is the only online host, the owner presses ▶ on #12 `新增登入頁`, and the result is `{ ok: true, data: { address: "t5b" } }`
- **THEN** the view showed no host select, and the page sent `{ "action": "create", "host": "macbook", "target": "t4w", "text": "#12 新增登入頁", "issue": 12 }` and selects `macbook` `t5b`

#### Scenario: Start for an issue on another host

- **WHEN** the view was opened from `macbook` `t4w`, its issue list has `root` `/Users/x/git/myAgent`, `macmini` is also online, the owner picks `macmini` and presses ▶ on #12 `新增登入頁`, and the result is `{ ok: true, data: { address: "t9a" } }`
- **THEN** the 目錄 field showed `/Users/x/git/myAgent`, the page sent `{ "action": "create", "host": "macmini", "cwd": "/Users/x/git/myAgent", "text": "#12 新增登入頁", "issue": 12 }` and selects `macmini` `t9a`

#### Scenario: Directory shown with only another host online

- **WHEN** the view was opened from `macbook` `t4w`, `macbook` goes offline and `macmini` is the only online host
- **THEN** the view shows no host select, shows the 目錄 field with the issue list's `root`, and ▶ sends `cwd` from that field to `macmini`

#### Scenario: Directory filled once the list loads

- **WHEN** the owner picks `macmini` before the `issues` result arrives, and the result then arrives with `root` `/Users/x/git/myAgent` while the 目錄 field is still empty
- **THEN** the 目錄 field shows `/Users/x/git/myAgent`; text the owner typed before the result arrived is kept instead

#### Scenario: Back to the view's host hides the directory

- **WHEN** the owner picks `macmini` and then `macbook` again
- **THEN** the 目錄 field is hidden and ▶ sends `target` `t4w`

#### Scenario: Start refused

- **WHEN** the result is `{ ok: false, error: "session_limit" }`
- **THEN** the view stays open, shows `session_limit`, and ▶ buttons are enabled again

##### Example: session name

| id | title | text sent |
| -- | ----- | --------- |
| 12 | `新增登入頁` | `#12 新增登入頁` |
| 7 | 70 × `a` | `#7 ` + 60 × `a` + `…` (64 characters) |
