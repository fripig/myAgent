# spectra-viewer Specification

## Purpose

Show a session repository's Spectra changes in the dashboard — active, parked and archived, with task progress and proposer — let the owner read their Markdown documents, and prepare `/spectra-*` commands in the session's prompt box. It brings the Herdr app mod `spectra-viewer` to the phone dashboard.

## Requirements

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

---
### Requirement: Changes grouped, sorted and filtered

The view SHALL show three groups in the order 進行中 (`active`), 暫存 (`parked`), 已封存 (`archived`), each with a toggle header `▾|▸ <group name>（<count>）`, where count is `<shown>/<total>` while a filter hides some changes and `<total>` otherwise. Empty groups SHALL still show their header with count 0. The archived group SHALL start collapsed when no stored preference exists. Each change row SHALL show its name, a progress label `<complete>/<total>` (or `—` when progress is null) coloured by status — `draft` (null progress), `notStarted` (0 complete), `inProgress`, `complete` (all complete) — the proposer when present, and the date of the active sort key. A sort selector SHALL offer 修改時間 (`modified`, newest first, default), 建立時間 (`created`, newest first) and 名稱 (`name`, ascending, case-insensitive); changes without the sort key's value SHALL come last, ordered by name. A text field SHALL filter by case-insensitive substring of the name. When the listing holds more than one distinct proposer, a row of proposer buttons (`全部` plus each proposer) SHALL filter to one proposer. Sorting and filtering SHALL NOT send a new `spectra` command. The sort key and the set of collapsed groups SHALL be stored in localStorage under `csr.spectra`; the filter text and proposer choice SHALL NOT be stored.

#### Scenario: Archived starts collapsed

- **WHEN** the view opens for the first time in a browser and the listing has 2 archived changes
- **THEN** the header shows `▸ 已封存（2）` and its rows are hidden

#### Scenario: Filtered count

- **WHEN** active holds `add-x`, `add-y`, `fix-z` and the filter text is `ADD`
- **THEN** the active header reads `▾ 進行中（2/3）` and only `add-x` and `add-y` are shown

##### Example: sorting

| Changes (name, createdAt, modifiedAt) | Sort | Order |
| ------------------------------------- | ---- | ----- |
| a (2026-11-01, 300), b (2026-11-03, 100), c (null, 200) | modified | a, c, b |
| a (2026-11-01, 300), b (2026-11-03, 100), c (null, 200) | created | b, a, c |
| `Beta`, `alpha`, `gamma` | name | alpha, Beta, gamma |
| a (null, null), b (null, 5) | modified | b, a |

##### Example: progress status

| progress | Label | Status |
| -------- | ----- | ------ |
| null | `—` | draft |
| 0/4 | `0/4` | notStarted |
| 2/4 | `2/4` | inProgress |
| 4/4 | `4/4` | complete |

---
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

---
### Requirement: Read a change document

An expanded change SHALL list its `docs` paths as buttons. Pressing one SHALL send `{ "action": "spectra-doc", "host", "target", "text": "<group>/<change name>/<doc path>" }` for the view's session and show a document reader titled `<change name> / <doc path>` with `讀取中…`, then the rendered document, or `<error>: <detail>` on failure or after `LIMITS.spectraResultTimeoutMs`. The reader SHALL have 重新整理 (send the same `spectra-doc` again) and ← (return to the change list with its expansion, filter and scroll position kept). The document SHALL be rendered from Markdown blocks — headings (levels 1–6), paragraphs, list items with optional checkbox state shown as `☐`/`☑`, fenced code blocks shown verbatim in monospace, horizontal rules, and other lines as paragraphs — with inline `` `code` `` and `**bold**` spans; every piece of document text SHALL be inserted as text, never parsed as HTML, and links SHALL be shown as their text without navigation.

#### Scenario: Document opened

- **WHEN** the owner expands active change `add-x` and presses `proposal.md`
- **THEN** the page sent `{ "type": "cmd", "host": "macbook", "action": "spectra-doc", "target": "t4w", "text": "active/add-x/proposal.md" }` and the reader title is `add-x / proposal.md`

#### Scenario: Markup shown as text

- **WHEN** a document contains the line `<img src=x onerror=alert(1)>`
- **THEN** the reader shows that line as literal text and creates no `img` element

##### Example: Markdown blocks

| Markdown | Block |
| -------- | ----- |
| `## Why` | heading level 2, text `Why` |
| `- [x] 1.1 Done` | list item, checked, text `1.1 Done` |
| `  - [ ] 2.1 Pending` | list item, unchecked, text `2.1 Pending` |
| `1. First` | list item, no checkbox, text `First` |
| ```` ```ts ```` … ```` ``` ```` | code block with the lines between, verbatim |
| `---` | horizontal rule |
| `Use **SHALL** and `` `x` ``` | paragraph with spans: text `Use `, bold `SHALL`, text ` and `, code `x` |
| `[docs](https://a.b)` | paragraph text `docs` |
