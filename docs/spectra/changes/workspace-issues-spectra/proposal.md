## Why

The `Issues` and `Spectra` buttons sit in the session panel header, which is already crowded (複製, 閱讀, A−/自動/A+, ↻), and they tie each list to one session. Issues and Spectra changes belong to a repository, which the owner thinks of as a Herdr workspace, so the owner wants both buttons in the top status bar and bound to the workspace.

## What Changes

- The top status bar (`header.bar`) gains `Issues` and `Spectra` buttons.
  - On a workspace page (`/?space=<workspace>`) they are always shown and act on that workspace.
  - On the main page they are shown only while a session is selected and act on that session's workspace.
- Each button resolves one source terminal for the workspace. It is the selected session when that session belongs to the workspace and its host is online. Otherwise it is the first workspace session (by address) on the first online host (by name) that has one. With no such session, both buttons are disabled.
- The views still send `issues` / `spectra` / `spectra-doc` with that host and target. The header meta line already names the host.
- **BREAKING (UI)**: the session panel no longer has `Issues` and `Spectra` buttons.
- Spectra change command buttons (`discuss`, `apply`, …) are disabled when no session is selected. A note says to select a session first.
- With no session selected, ← closes the Issues or Spectra view and returns to the list.
- Opening one view closes the other.

## Non-Goals (optional)

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `issue-tracker`: the issue view opens from the top bar for a workspace instead of from the session panel.
- `spectra-viewer`: the Spectra view opens from the top bar for a workspace. Change commands need a selected session.

## Impact

- Affected specs: `issue-tracker`, `spectra-viewer`.
- Affected code:
  - worker/public/index.html (buttons move to the header);
  - worker/public/style.css;
  - worker/src/dashboard/model.ts (new pure resolver for a workspace's source terminal);
  - worker/src/dashboard/main.ts (button visibility and state, opening, ← behaviour, command buttons);
  - worker/test (new resolver tests, adjusted issues/spectra tests);
  - demo/check.mjs (clicks the moved buttons);
  - README.md.
- No change to the host agent or the hub protocol.
