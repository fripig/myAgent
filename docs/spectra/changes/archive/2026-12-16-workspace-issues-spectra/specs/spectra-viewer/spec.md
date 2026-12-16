## MODIFIED Requirements

### Requirement: Open the Spectra view from a session

Pressing the top bar `Spectra` button (issue-tracker "Workspace buttons in the top bar") SHALL do four things:
- resolve `workspaceSource` once;
- close the issue view if it is open;
- open the Spectra view in place of the session panel for that host and session;
- send `{ "action": "spectra", "host": <host>, "target": <address> }`.

The view SHALL keep that host and target while it stays open.

**Loading.** The view SHALL show `讀取中…` until the result arrives or `LIMITS.spectraResultTimeoutMs` (20000 ms) passes.

**Result.** On `ok: true` the header SHALL show `Spectra · <root basename>`, and a meta line `<host> · 更新於 HH:MM:SS` (24-hour, local time of the result). It SHALL also show:
- `.spectra.yaml 的 spec_dir 無法使用（<warning>），改用 openspec` when `data.warning` is set;
- `change 太多，只列出前 1000 個` when `data.truncated` is true.

On failure or timeout it SHALL show `<error>: <detail>` (or `<error>` without detail).

**Buttons.** A 重新整理 button SHALL send `spectra` again for the same host and target. A ← button on the change list SHALL close the view: it returns to the session panel when a session is selected, and to the list otherwise.

**Closing.** Selecting a session SHALL close the view. A result arriving after a newer request, or after the view closed, SHALL be ignored.

#### Scenario: View opened

- **WHEN** the owner selects `myAgent / Claude Code` (`t4w`) on online `macbook` and presses the top bar `Spectra`, and the result is `{ ok: true, data: { root: "/Users/x/git/myAgent", specDir: "docs/spectra", truncated: false, active: [...], parked: [], archived: [...] } }`
- **THEN** the page sent `{ "type": "cmd", "host": "macbook", "action": "spectra", "target": "t4w" }`, the header reads `Spectra · myAgent` and its meta line starts with `macbook`

#### Scenario: Failure shown

- **WHEN** the result is `{ ok: false, error: "spectra_failed", detail: "not a git repository" }`
- **THEN** the view shows `spectra_failed: not a git repository`

#### Scenario: Offline host

- **WHEN** every host with a session in the workspace is offline
- **THEN** the top bar `Spectra` button is disabled

#### Scenario: Issues view replaced

- **WHEN** the issue view is open and the owner presses the top bar `Spectra`
- **THEN** the issue view closes and the Spectra view is shown

### Requirement: Change actions prepare commands in the prompt box

Pressing a change row SHALL expand it to show its documents and actions; pressing it again SHALL collapse it.

**Command buttons.** For `active` and `parked` changes the actions SHALL be buttons `discuss`, `apply`, `ingest`, `archive`, `commit`. Pressing one SHALL:
- set the session panel's prompt box to exactly `/spectra-<button> <change name>`, replacing its previous content;
- close the Spectra view;
- focus the prompt box.

It SHALL NOT send any command.

**Without a selected session.** While no session is selected, these buttons SHALL be disabled, and the expanded change SHALL show `先選一個 session 才能準備指令`.

**Archived changes** SHALL show no command buttons.

**Copying the name.** Every change SHALL show a `複製名稱` button. It writes the bare change name to the clipboard and then shows `已複製`, or `無法複製` when the clipboard write fails.

#### Scenario: Apply prepared, not sent

- **WHEN** a session is selected, its prompt box holds `hello`, and the owner expands active change `add-x` and presses `apply`
- **THEN** the session panel is shown with the prompt box holding `/spectra-apply add-x`, and no `send` command was sent

#### Scenario: No session selected

- **WHEN** the Spectra view was opened on `/?space=acme-web` with no session selected and the owner expands active change `add-x`
- **THEN** `discuss`, `apply`, `ingest`, `archive` and `commit` are disabled, `先選一個 session 才能準備指令` is shown, and `複製名稱` still works

#### Scenario: Archived change has no commands

- **WHEN** the owner expands archived change `2026-11-01-old`
- **THEN** no `discuss`, `apply`, `ingest`, `archive` or `commit` button is shown and `複製名稱` is shown
