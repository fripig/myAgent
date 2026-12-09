## Why

The session list shows each terminal's status and herdr's one-line status message, but not what the session is working toward. Claude Code already writes that: when the owner has been away, it records a recap ("goal, where it stands, next step") in the session transcript as a `system` entry with `subtype: "away_summary"`. The owner, looking at the dashboard from a phone, has to open each session and scroll to find it.

## What Changes

- The host agent finds, for each live local Claude Code terminal, the Claude Code session running in it (`hc get` foreground pid → `~/.claude/sessions/<pid>.json` → `sessionId` → transcript file) and reads the latest recap from the end of that transcript.
- Snapshot terminals gain two optional fields: `recap` (the recap text, without Claude Code's ` (turn off recaps in /config)` suffix, at most 400 characters) and `recapAt` (when Claude Code wrote it, epoch milliseconds). Status-event merges keep them.
- Each session row in the dashboard shows the recap as an extra muted line, clamped to two lines, with its age (for example `3 小時前`); the session panel shows the full recap.
- Recap is never put in a push notification.
- A terminal with no recap (not Claude Code, recaps turned off, none written yet, or any file missing or unreadable) shows no recap line and causes no error.

## Non-Goals

Recorded in design.md.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `host-agent`: snapshots carry each Claude Code terminal's latest recap and its time.
- `session-dashboard`: session rows and the session panel show the recap and its age.

## Impact

- Affected specs: host-agent, session-dashboard
- Affected code: shared/protocol.ts (`Terminal` fields, a recap length limit in `LIMITS`), agent/src/agent.ts (snapshot building), a new agent/src/recap.ts (session lookup and transcript tail read), agent/src/terminals.ts (carry the fields; agent/src/status.ts needs no change because its fingerprint already leaves them out), worker/src/dashboard/model.ts, worker/src/dashboard/main.ts, worker/public/style.css, worker/public/index.html.
- Depends on undocumented Claude Code files (`~/.claude/sessions/<pid>.json` and the `away_summary` transcript entry); a format change makes the recap disappear, not fail.
- The relay hub stores and replays snapshots unchanged; recap text enlarges the stored snapshot (estimate: at most 40 sessions × 400 characters × 3 bytes ≈ 48 KB).
- The working tree currently holds uncommitted work of change `add-pwa-push` in shared/protocol.ts, worker/src/dashboard/main.ts, worker/public/style.css and worker/public/index.html; implementation must start after that work is committed.
