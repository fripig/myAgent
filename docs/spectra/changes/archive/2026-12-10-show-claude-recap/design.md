## Context

The dashboard lists Claude Code sessions from host-agent snapshots built on herdr-core (`hc ls`, `hc get`, `hc events`). Each row shows a label, a status pill and a second line with herdr's status message (`statusMsg`) or the address. Claude Code itself writes a recap when the owner has been away: a transcript line `{"type":"system","subtype":"away_summary","content":"…","timestamp":"…"}`. herdr-core does not expose it; herdr's `status.msg` is a different, shorter text.

Facts measured on the MacBook on 2026-12-09:

- `hc get --json <t>` reports `foreground.pid`, which equals the `pid` of `~/.claude/sessions/<pid>.json` (checked for `t3m`: pid 68637, `sessionId` `cb209ec7-…`, `cwd` matching the terminal).
- All 23 files in `~/.claude/sessions/*.json` had `sessionId` and `cwd`; 4 of them had no transcript.
- Across 588 recaps in the 200 most recent transcripts (Claude Code 2.1.289–2.1.337): length median 126, 95th percentile 185, max 286 characters; 185 of them end with ` (turn off recaps in /config)`, 403 do not.
- For the live sessions, the last recap sat 0.5 KB–2.93 MB from the end of the transcript; 7 had none. The largest transcript is 54 MB.

## Goals / Non-Goals

**Goals:**

- Show, for each Claude Code session in the list, the latest recap and how old it is, without opening the session.
- Keep the host agent's cost bounded: a 60-second snapshot cycle with up to 40 sessions must not re-read large transcripts.

**Non-Goals:**

- Generating a summary ourselves (calling a model, or summarising screen text).
- Recaps for non-Claude launchers (Codex and other tagged terminals).
- Searching or filtering by recap text; sorting or grouping by recap age.
- Putting recap text into Web Push payloads (they stay `{ host, address, label }`).
- Pushing a status frame the moment a recap appears; up to one snapshot interval of delay is accepted.
- Hiding a recap that is older than the session's latest activity; the age is shown instead.

## Decisions

### Recap lookup goes through the foreground pid and Claude Code's session file

The agent maps a terminal to its Claude Code session by `hc get --json` → `foreground.pid` → `~/.claude/sessions/<pid>.json` → `sessionId`, then finds the transcript by globbing `~/.claude/projects/*/<sessionId>.jsonl`. Globbing by the unique `sessionId` avoids re-implementing Claude Code's cwd-to-directory-name rule (it already differs from a plain `/`→`-` replacement: `you_are_right` became `you-are-right`).

Alternatives: matching `~/.claude/sessions/*.json` to terminals by `cwd` fails when several sessions share a directory (four live sessions in `newssite` on 2026-12-09); reading herdr's `status.msg` gives a different text.

### Transcript tail read with a stat cache

`agent/src/recap.ts` reads the transcript backwards in 256 KiB chunks, stopping at the first `away_summary` line found or after 4 MiB, and caches the result per transcript path keyed by `(size, mtimeMs)`. An unchanged transcript costs one `stat` per snapshot. Because transcripts are only appended to, a transcript that grew since the last scan is read only from the start of its last line at that scan (so a line still being written then is read whole); the earlier recap is kept unless the new bytes hold a newer one or it is now more than 4 MiB from the end. A transcript that shrank, changed without growing, or grew by more than 4 MiB is scanned again from its end. The 4 MiB bound is an estimate from the measured 2.93 MB maximum distance; a recap further back than that is shown as absent. The pid for each address is cached while the address's session file keeps existing, so `hc get` runs only for new terminals or after Claude Code restarts in one; a pid whose session file does not exist is checked with `hc get` again only every 10 minutes (`NO_SESSION_RECHECK_MS`, an estimate: Claude Code restarts in one terminal are rare).

Alternative: reading the whole transcript each time costs up to 54 MB per session per minute.

### Recap rides on snapshots, not status frames

The recaps are looked up at the start of each 60-second snapshot, from their own `hc ls`, before the `hc ls` the snapshot is built from, and then attached without waiting. A slow lookup therefore never sits between that `hc ls` and the snapshot, where a status change (for example to `blocked`, which arms a push) could be overwritten by the older `hc ls` status. The tracker keeps `recap`/`recapAt` when merging status events but they are not in the status-frame fingerprint. Because the agent already skips a snapshot only when its terminals JSON is unchanged, a new recap automatically makes the next snapshot go out. This reuses the existing snapshot path and the hub's stored snapshot replay, so the relay hub needs no change.

Alternative: a new `recap` frame type would need hub storage, replay and dashboard merging for a value that changes a few times an hour.

### Recap length limit of 400 characters

`LIMITS.maxRecapChars = 400` bounds the snapshot the hub stores: estimate 40 sessions × 400 characters × 3 bytes ≈ 48 KB of recap text, inside the 128 KiB Durable Object value limit together with the other fields. Measured recaps are at most 286 characters, so the cut almost never applies. If stored snapshots near the limit, measure `JSON.stringify(snapshot).length` in the hub before raising it.

### Recap line in the row is a clamped third line with its age

The row gets a third element `.recap` (two-line CSS clamp) holding the text and a separate `.recap-age` span; the panel gets a `#p-recap` block below `#p-msg`. The age is computed at render time by a pure function in `worker/src/dashboard/model.ts` so it can be tested with node's test runner; rows re-render on every incoming frame and on the agent's 60-second snapshot cadence, which is precise enough for minute/hour/day granularity.

## Implementation Contract

**Behavior**: each Claude Code row in the dashboard shows the latest Claude Code recap (two lines max) and its age such as `3 小時前`; selecting the row shows the whole recap in the panel. Sessions with no recap look exactly as they do today.

**Data shape**: `Terminal` in `shared/protocol.ts` gains `recap?: string` and `recapAt?: number` (epoch ms). `LIMITS.maxRecapChars = 400`. `Row` in the dashboard model gains `recap?: string` and `recapAt?: number`. A new exported function `recapAge(recapAt: number, now: number): string` returns `剛剛`, `N 分鐘前`, `N 小時前` or `N 天前`.

**Host agent interface**: `agent/src/recap.ts` exports a reader created with a home directory and filesystem functions, with one method taking a pid and returning `{ recap, recapAt } | undefined`. `AgentDeps` gains an optional recap reader; without it no terminal carries a recap (existing tests keep working unchanged).

**Failure modes**: every failure in the lookup chain (no `foreground.pid`, session file missing or unparsable, `sessionId` not a UUID, no transcript, read error, no matching line, unparsable timestamp, empty text after cleanup) yields no recap for that terminal, silently: nothing is logged per snapshot, no error frame is sent, and the rest of the snapshot is unaffected.

**Acceptance criteria**:

- `cd agent && npm test` passes, including new tests in `agent/test/recap.test.ts` covering every row of the spec's "recap text cleanup" example, the unsafe `sessionId`, a recap beyond 4 MiB (absent), the stat cache (a second call on an unchanged file does not read it), and a snapshot test showing `recap` on a claude-code terminal and none on a tagged launcher terminal.
- `cd worker && npm test` passes, including tests for `recapAge` covering every row of the spec's "recap age" example and for rows carrying `recap`.
- `demo/run.sh check` passes after the mock agent gives some terminals a recap, and a screenshot shows the recap line.
- On the MacBook, after restarting the launchd agent, the dashboard shows the recap of `t3m` (or another live session that has one) within 60 seconds.

**In scope**: host-agent recap lookup and snapshot fields; dashboard row and panel display; demo mock data.

**Out of scope**: relay hub code (it forwards and stores terminals unchanged); filtering; push payloads; non-Claude launchers.

## Risks / Trade-offs

- [Claude Code changes `~/.claude/sessions` or the `away_summary` entry] → the lookup yields nothing and rows look as they do today; no crash. Fixed by updating `recap.ts` only.
- [A recap is stale after the owner already acted on it] → the age is always shown next to it.
- [Recap text exposes work details to anyone who can open the dashboard] → it is behind the same Cloudflare Access policy as screen contents, which are more detailed; it is not put into push payloads.
- [Path traversal through a crafted `sessionId`] → `sessionId` must match the UUID pattern before it is used in a path.
- [Uncommitted `add-pwa-push` work touches `shared/protocol.ts`, `worker/src/dashboard/main.ts` and the public files] → start implementation only after that work is committed, so this change's diff stays separate.

## Migration Plan

Additive: old dashboards ignore the new fields, and a dashboard deployed before the agent shows no recap lines. Deploy order does not matter. Rollback: revert the agent; rows lose the recap line at the next snapshot.
