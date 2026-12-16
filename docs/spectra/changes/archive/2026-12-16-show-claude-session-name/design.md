## Context

The dashboard labels a session with Herdr's `where` ("workspace / tab"), else the `csr.name` label of a dashboard-created session, else the folder name (`terminalLabel` in shared/protocol.ts). Its text search matches only label, `cwd`, address and host (`matches` in worker/src/dashboard/model.ts). Claude Code's own session name is never read, so a session the owner named `daily-issue-report-history` on macbook2 is listed as something like `reports / 1` and the search cannot find it.

Claude Code writes `<config folder>/sessions/<pid>.json` for every running session. Besides `sessionId` (already used for recaps) it holds `name` and `nameSource`. Measured on this MacBook on 2026-12-16 (18 session files, Claude Code 2.1.327–2.1.348): `nameSource` was `user` (set by `claude -n` or `/rename`), `auto` (chosen by Claude Code from the conversation, e.g. `安全性套件升版清單`) or `derived` (folder name plus a two-character suffix, e.g. `newssite-34`); one file had neither field; the longest `name` was 40 characters. This file is not a documented interface: every failure means "no name".

The agent already resolves a terminal's pid and reads this file in `createRecapReader().readAll` (agent/src/recap.ts), including the extra `configDir` folders of other accounts.

## Goals / Non-Goals

**Goals:**

- The agent sends Claude Code's session name as `Terminal.sessionName` when `nameSource` is `user` or `auto`.
- The dashboard shows it in the row's second line and the panel meta line, and the text search matches it.
- Hosts with an older agent keep working unchanged.

**Non-Goals:**

- Reading `custom-title` lines from the transcript.
- Changing the row label, grouping key or sort key.
- Renaming sessions from the dashboard or touching Herdr tab names.
- Listing sessions outside Herdr.

## Decisions

### Read the name from the session file, not the transcript

The session file holds the current name in one small JSON read the agent already performs. The transcript only records `custom-title` lines at rename time; such a line may lie beyond the 4 MiB backward scan window, and `auto` names are not written there at all.

Alternative considered: scanning the transcript for `custom-title` — rejected for the two reasons above.

### Show `user` and `auto` names, skip `derived`

`derived` names are the folder name plus a random suffix: they add nothing over the folder already shown. The owner chose this on 2026-12-16.

### Put the name in the second line after the host, not in the label

The label stays the Herdr name so grouping, sorting and the workspace key do not move. The owner chose this on 2026-12-16. When the label already contains the name (dashboard-created issue sessions give the tab and the Claude session the same name), the name is not repeated.

Alternative considered: replace the label (changes sort order) or append in parentheses (long titles get cut on phones).

### Name lookup is independent of transcript caching

`readAll` returns cached facts when the transcript size and mtime are unchanged, and returns `{}` when no transcript is found. The name SHALL come from the session file text read on every call, before and regardless of the transcript lookup, so a `/rename` (which does not necessarily grow the transcript) shows up in the next snapshot, and a fresh session without a transcript still gets its name.

### Sub-line text built by pure functions in model.ts

The row's second line and the panel meta line are composed in worker/src/dashboard/main.ts today. They move into exported pure functions in worker/src/dashboard/model.ts (`rowSubLine(row, showHost)` and `panelMetaLine(host, address, row)`) so tests can check the text without a DOM.

## Implementation Contract

**Behavior**

- Agent: each local `claude-code` terminal not started by a tagged launcher carries `sessionName` when its session file has `nameSource` `user` or `auto` and a non-empty cleaned `name`. Changes appear with the next periodic snapshot (at most `SNAPSHOT_INTERVAL_MS`, 60 s, later). Status frames keep the last `sessionName`.
- Dashboard: row second line = `[host (when shown), sessionName (when present and not in label), launcherLabel, statusMsg ?? address]` joined with ` · `, empty parts dropped. Panel meta = `[host, sessionName (same condition), address, status ?? 已結束]` joined with ` · `. Search matches `sessionName` case-insensitively.

**Interface / data shape**

- `shared/protocol.ts`: `Terminal.sessionName?: string`; `LIMITS.maxClaudeSessionNameChars = 200` (estimate: 5× the longest name measured, 40; a longer name is cut, never rejected).
- `agent/src/recap.ts`: `TranscriptFacts.sessionName?: string`; exported `cleanSessionName(name: string): string | undefined` (control characters removed, trimmed, cut to the limit with `…`); `readAll(pid)` fills `sessionName` from the session file whenever that file is found, even when the transcript is missing or cached.
- `agent/src/terminals.ts` `toTerminal`: copy a non-empty string `sessionName` (`HcTerminalRecord` in agent/src/hc.ts already accepts extra fields, so it needs no change).
- `agent/src/agent.ts` `lookupRecaps` keeps facts that have a `sessionName` even without recap or report; `refreshSnapshot` puts `sessionName` on the record.
- `worker/src/dashboard/model.ts`: `Row.sessionName?: string`, set in `allRows` from a non-empty string; `matches` includes it; new `rowSubLine` and `panelMetaLine`.
- `worker/src/dashboard/main.ts`: `rowButton` and the panel render use those functions with `textContent`.

**Failure modes**

- Missing, unreadable or invalid session file, other `nameSource`, non-string or blank `name`: no `sessionName`, no error frame, snapshot still sent.
- Hub: passes terminals through unchanged; no Worker hub change.
- Older agent: no field; dashboard output identical to today.

**Acceptance criteria**

- `agent/test/recap.test.ts`: cases from the "session name cleanup" example, `derived` skipped, name present with no transcript, name updated while the transcript is unchanged, `configDir` folder used.
- `agent/test/connection.test.ts`: snapshot carries `sessionName`; a name change alone makes the next periodic snapshot differ; a status event keeps it; a tagged-launcher terminal never carries it.
- `worker/test/list-controls.test.ts` (search) and a new or extended worker test for `rowSubLine` / `panelMetaLine`, covering the spec scenarios including the label-contains case and older-agent rows.
- `npm test` in agent and worker pass; `demo/run.sh check` passes (see memory demo-ui-check).
- Live: after deploying the Worker and updating the macbook agent, a session renamed with `/rename` shows its name in its row within about 60 s and is found by the search.

**Scope**

- In: protocol field and limit, agent session-file read, dashboard row / panel / search, tests, README feature note.
- Out: transcript `custom-title`, label or grouping changes, the Needs-input group's membership rules (its rows use the same row rendering, so they show the name too), agent deployment on macbook2 (owner).

## Risks / Trade-offs

- [Undocumented file format] Claude Code could rename or drop `name` / `nameSource` → the field silently disappears; nothing breaks.
- [`auto` names change] Claude Code may re-title a session as the conversation goes on → the shown name changes; acceptable, it is what Claude Code shows the owner.
- [Mixed agent versions] Until all three agents are updated, only some hosts show names. macbook2 is updated by the owner.
