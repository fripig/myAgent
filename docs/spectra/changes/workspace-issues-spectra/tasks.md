## 1. Choosing the session to query

- [x] 1.1 Add the exported `workspaceSource(model, workspace, selected)` to worker/src/dashboard/model.ts, following the design decision "Source terminal resolved by a pure function". The rules, in order:
  - return the selected session when it exists, belongs to the workspace and its host is online;
  - otherwise return the smallest-address session of the workspace on the first online host (A→Z);
  - otherwise return null.

  Verify with new `workspaceSource` example tests in worker/test/space.test.ts (node test). They cover selected online, offline fallback (`t12` before `t9`), a selection in another workspace, the A→Z host order, and a no-online result of null. The new tests fail before the function exists and pass after.

## 2. Moving the buttons to the top bar

- [x] 2.1 [after: 1.1] Implement the issue-tracker requirement "Workspace buttons in the top bar", following the design decision "Buttons live in a new `#ws-tools` span inside `header.bar`".
  - Move `#issues-open` and `#spectra-open` out of the session panel into a new `#ws-tools` span in `header.bar` (worker/public/index.html, worker/public/style.css).
  - In worker/src/dashboard/main.ts `render()`:
    - hide the group on the main page with no selected row;
    - always show it on a workspace page;
    - disable both buttons with the title `這個 workspace 沒有在線的 session` when `workspaceSource` returns null.
  - Remove both ids from the panel's offline-disable list.

  Verify with `npm run typecheck` in worker/, and with demo checks (task 3.1) that:
  - the panel has no Issues/Spectra button;
  - the group is hidden on the main page with nothing selected;
  - the header has no horizontal overflow at all 8 widths.
- [x] 2.2 [after: 2.1] Implement the modified requirements "Open the issue view from a session" (issue-tracker) and "Open the Spectra view from a session" (spectra-viewer), following the design decision "Opening resolves once; the view keeps its host and target".
  - `openIssues()` and `openSpectra()` resolve `workspaceSource` once and store its host and target.
  - Opening one view closes the other.
  - ← (`#i-back`, and `#s-back` on the change list) closes the view, back to the panel when a session is selected, else to the list.
  - Verify with demo checks (task 3.1):
    - Issues and Spectra open from the top bar for the selected session;
    - on `/?space=acme-web` with nothing selected, Spectra queries `buildbox` (meta line starts with `buildbox`) and ← returns to the list.
- [x] 2.3 [after: 2.2] Implement the modified requirement "Change actions prepare commands in the prompt box", following the design decision "Without a selected session".
  - With no session selected, `discuss`, `apply`, `ingest`, `archive` and `commit` are disabled, and the expanded change shows `先選一個 session 才能準備指令`.
  - With a session selected they fill the prompt box as before.
  - Verify with a demo check (task 3.1) on `/?space=acme-web`, and with a demo check that `apply` fills the selected session's prompt box with `/spectra-apply checkout-rounding-fix`.

## 3. Checks and docs

- [x] 3.1 [after: 2.3] Update demo/check.mjs to open the views from `#ws-tools` and add the checks named in tasks 2.1–2.3. Verify that `demo/run.sh check` exits 0 with "all checks passed at 8 widths", and that the worker suite (`npm run typecheck`, vitest and the node tests in worker/) passes.
- [x] 3.2 [after: 3.1] Update README.md: Issues and Spectra now sit in the top bar and act on the workspace (always on a workspace page, only with a selected session on the main page), and Spectra commands need a selected session. Verify by content review that README no longer says the buttons are in the session panel.
