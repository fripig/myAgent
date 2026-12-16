## Context

Today the session panel header (`#panel .panel-head`) carries `#issues-open` and `#spectra-open`. `openIssues()` and `openSpectra()` in worker/src/dashboard/main.ts copy `selected.host` / `selected.address` into `issueView` / `spectraView`. On the host agent, `issues`, `spectra` and `spectra-doc` resolve the repository from that target's directory (`siblingDir`). A workspace is `workspaceOf(t)` in worker/src/dashboard/model.ts, which is the Herdr `where` before " / ". One workspace can have sessions on several hosts.

The workspace page (`/?space=<workspace>`, `space` in main.ts) already has a header block (`#space-head`) with the name, ＋ and 全部. `header.bar` is sticky and stays visible while the panel or a view is shown, at every width. Under 900 px it wraps (this change raises the wrap width from 600 px, so the space name, Issues/Spectra, the notification control and the connection state fit at 600–899 px).

## Goals / Non-Goals

**Goals:**

- Show `Issues` and `Spectra` in `header.bar`, bound to a workspace:
  - on a workspace page, that workspace, always shown;
  - on the main page, the selected session's workspace, shown only while a session is selected.
- Choose the host and target the view queries by a fixed, testable rule.
- Remove both buttons from the session panel.
- Keep the Spectra command buttons safe when no session is selected.

**Non-Goals:**

- No host agent or protocol change. There is no new `cwd`-based `issues` / `spectra` command.
- No host selector inside the views. Only the existing ▶ "開在" select stays.
- No change to how the views list, filter, start sessions or read documents.
- No button on workspace group headers of the main page.

## Decisions

### Source terminal resolved by a pure function

Add `workspaceSource(m: Model, workspace: string, selected: { host: string; address: string } | null): { host: string; address: string } | null` to model.ts. The rules, in order:

1. If `selected` is set, its row exists, `row.workspace === workspace` and its host is online, return `selected`.
2. Otherwise go through the online hosts in `onlineHosts(m)` order (A→Z). Take the first host that has listed rows (`allRows`) with `workspace === workspace`, and return the row on it with the smallest `address` (plain string comparison).
3. Otherwise return `null`.

Alternative considered: always use the first online host. It was rejected because the owner chose "selected session's host first": local Spectra files can differ per host, and the selected one is what the owner is looking at.

### Buttons live in a new `#ws-tools` span inside `header.bar`

The span is placed after `#space-head`. It holds `<button id="issues-open" class="chip">Issues</button>` and `<button id="spectra-open" class="chip">Spectra</button>`, so the ids are kept. It is hidden when there is no workspace:

- on the main page with nothing selected;
- on the main page when the selected row no longer exists.

Both buttons are disabled when `workspaceSource(...)` returns `null`. Their visibility and disabled state are refreshed in `render()`. Under 900 px the span keeps its own place in the wrapped bar, and nothing may overflow horizontally (the demo check measures it).

Alternative: keep the buttons in the panel and add copies in the header. Rejected; the owner asked to move them.

### Opening resolves once; the view keeps its host and target

`openIssues()` and `openSpectra()` call `workspaceSource` once and store the result in the view state, as today. Later list updates do not move an open view to another host. Opening one view closes the other.

The existing rule "selecting a session closes the views" stays as it is (`select()` clears both).

### Without a selected session

- ← (`#i-back`, `#s-back` on the change list) closes the view. With nothing selected the panel stays hidden, so the list or empty area shows again.
- Spectra command buttons (`discuss`, `apply`, `ingest`, `archive`, `commit`) are disabled when `selected` is null. The expanded change shows the note `先選一個 session 才能準備指令`.
- `複製名稱` and document reading keep working.

## Implementation Contract

**Behavior**

- **Main page, nothing selected:** `#ws-tools` is hidden.
- **Main page, session selected:** `#ws-tools` is shown, for `workspaceOf` of that session's row.
  - Pressing `Issues` with the selected session online sends `{ action: "issues", host: <selected host>, target: <selected address> }`.
  - When the selected host is offline but another online host has a session in the same workspace, the command goes to that host and that host's smallest-address session in the workspace.
  - When no online host has a session in the workspace, both buttons are disabled.
- **Workspace page `/?space=W`:** `#ws-tools` is always shown.
  - With nothing selected, `Issues` goes to the first online host (A→Z) with a session in W, to the smallest address there.
  - When W has no online session, both buttons are disabled.
- **View header:** the meta line keeps `<host> · 更新於 HH:MM:SS` (`i-meta` / `s-meta` already include `v.host`), so the queried host is visible.
- **Session panel:** `#panel` contains no `#issues-open` or `#spectra-open`.
- **Spectra commands without a selection:** with no session selected, command buttons are disabled and the note is shown. With a session selected, a command button still fills the prompt box as today.

**Interface / data shape**

- `workspaceSource` is exported from worker/src/dashboard/model.ts with the signature above.
- No protocol, hub or agent change.

**Failure modes**

- The resolver returns `null` and the buttons are disabled. The tooltip `title` is `這個 workspace 沒有在線的 session`.
- Command failures show exactly as today.

**Acceptance**

- worker/test/space.test.ts gains `workspaceSource` example tests (node test, already registered):
  - selected online;
  - selected offline with a fallback;
  - selected in another workspace;
  - several hosts, ordered A→Z;
  - several addresses on one host;
  - no online session gives `null`.
- worker typecheck, vitest and the node tests all pass.
- demo/check.mjs runs at 8 widths, opens Issues and Spectra from `#ws-tools` and checks:
  - the panel has no Issues/Spectra button;
  - `#ws-tools` is hidden on the main page with nothing selected;
  - on `/?space=acme-web` with nothing selected, Spectra opens and its command buttons are disabled with the note, and ← returns to the list;
  - the header has no horizontal overflow.
- README describes the new location.

**Scope**

- In scope: worker/public/index.html, worker/public/style.css, worker/src/dashboard/model.ts, worker/src/dashboard/main.ts, worker/test/space.test.ts, demo/check.mjs, README.md.
- Out of scope: agent/, shared/protocol.ts, worker/src/hub.ts.

## Risks / Trade-offs

- [The header gets crowded on phones, next to the push controls and 已連線] → Mitigation: the chips are 26 px high in the bar and the bar wraps under 900 px. The demo check measures overflow at 8 widths.
- [The fallback session may sit in a different folder than the owner expects (e.g. a worktree)] → Mitigation: the view meta shows the host. The repository root basename in the title shows which repo was read.
- [On the main page the buttons disappear when nothing is selected] → Accepted. The owner chose this, and the workspace page keeps them always shown.
