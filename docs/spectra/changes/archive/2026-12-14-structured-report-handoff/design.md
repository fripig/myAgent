## Context

Sessions are already started for an issue with `create` + `issue`, and that first prompt (`issuePrompt` in agent/src/issues.ts) makes the new session read the issue's comments. The owner hands work over today by reading those comments and git state. The host agent already reads Claude Code transcripts for recaps (agent/src/recap.ts: pid → `~/.claude/sessions/<pid>.json` → `~/.claude/projects/*/<sessionId>.jsonl`, scanning backwards at most 4 MiB, caching by size/mtime). The hub stores only one snapshot per host and forwards `cmd` frames, passing `text` through unchanged (relay-hub "Command routing and results"). Every program the agent runs outside `hc` is `git`, `gh` or `glab` with fixed arguments through `/bin/zsh -lc 'exec "$@"' csr`.

Assistant transcript lines look like `{"type":"assistant","isSidechain":false,"uuid":"…","timestamp":"…","message":{"role":"assistant","content":[{"type":"text","text":"…"},{"type":"tool_use",…}]}}` (checked on a live transcript, 2026-12-14).

## Goals / Non-Goals

**Goals:**

- One fixed report shape, written by Claude at the end of a task, that becomes the issue comment the next session reads.
- The owner sees reports across hosts, posts the ones that need review, answers decisions, and hands an issue to a new session, all from the dashboard.

**Non-Goals:**

- Storing reports or report history in the hub or anywhere besides the issue and the transcript. Rejected: the issue already is the durable, cross-host record and the existing handoff path reads it.
- A task entity separate from issues.
- Forcing a report with a Stop hook. Rejected for now: every stop, plain Q&A included, would cost a turn. Revisit if `reportInvalid` or missing reports turn out frequent.
- Blocking a hand-off while a report is unposted (a reminder only, decided in discussion).
- Editing the owner's global `~/.claude/CLAUDE.md`; setup docs say how to install the skill.

## Decisions

### Claude writes the report; the agent only reads it

The block is produced by Claude following `skills/csr-report/SKILL.md`. Alternatives: mechanical collection (git log, diff stats) gives no blockers or decisions; a blocking Stop hook guarantees a report but adds a turn on every stop.

### Report read from the transcript beside the recap

A new reader in agent/src/report.ts reuses the recap lookup (pid → session id → transcript path) and the same bounded backwards scan, matching assistant lines that hold a `csr-report` fence. The lookup and the scan stay in agent/src/recap.ts, which now runs a list of line parsers (`PARSERS`: the recap parser and report.ts's `parseReportLine`) over the transcript tail and exposes both results through `readAll()`; `read()` keeps returning only the recap. So the transcript-path cache is shared and a changed transcript is scanned once for both markers, and a snapshot does not read the tail twice. Extracting the lookup into a separate helper was considered and not needed once one scan served both readers.

### Report id is the transcript line uuid

Stable, already unique, needs nothing from Claude, and lets `post-report` refuse a press made against a report a newer one has replaced (`report_changed`).

### The agent builds the comment body; the browser sends only the id

`post-report` carries the id in `text` (hub needs no change). The body is built on the host from the report it read, so a browser or hub cannot make the agent post arbitrary text. `<issue>` comes from the validated report and `<body>` is one argv element, so no shell parsing applies.

### Posted ids recorded in a local file

`~/.config/claude-session-remote/posted-reports.json` (latest 500 ids with URL) keeps a restart from re-posting and gives `postedUrl` for agent-posted reports. Alternative: checking issue comments for the `<!-- csr-report <id> -->` marker on each snapshot costs a `gh` call per report per snapshot. The marker is still written so a duplicate is detectable by hand.

### Routing rule is conservative

Any number stated as a finding, or doubt, means `review`. A wrong call then costs one press, never an unreviewed public number — matching the owner's rule that data conclusions are reviewed before reaching an issue.

### Comment format defined once in the spec, implemented twice

Claude (via the skill text) and the agent (via code) both render session-report "Issue comment format". The skill quotes the format verbatim and a test in agent/test checks the agent output against the spec example, so drift shows up as a failing test or a visible difference in comments.

## Implementation Contract

**Behavior**

- A Claude Code session with the skill installed ends a finished, stuck or decision-needing turn with a `csr-report` block; within one periodic snapshot the dashboard row shows 已貼 / 待確認 / 未貼 with the summary.
- `待確認` reports and unanswered decisions appear under `待處理回報`; 「貼到 issue」 posts the comment; option buttons send `<question> → <option>`; 「接手」 starts a session for the issue on a chosen host.

**Interface / data shape**

- shared/protocol.ts: `Terminal.report?: SessionReport`, `Terminal.reportInvalid?: number`; `SessionReport = { id, at, issue: number | null, summary, commits: {sha,title}[], verification: {command,result}[], blockers: string[], decisions: {question, options: string[]}[], post: "posted" | "review" | "none", url?, postedUrl? }`; `ACTIONS` gains `post-report`; error codes gain `report_changed`, `no_issue`, `post_failed`; bounds in `LIMITS` (summary 600, strings 200, options 80, url 500, commits 20, verification 10, blockers 10, decisions 5, posted ids 500).
- Command: `{ type: "cmd", host, action: "post-report", target, text: <report id> }` → `result` `{ ok: true, data: { url } }` or `ok: false` with one of the codes above, `target_not_allowed`, or `action_not_allowed`.
- Skill file: skills/csr-report/SKILL.md with frontmatter `name: csr-report` and a description that triggers on finishing, getting stuck, or needing a decision.

**Failure modes**

- No block, unreadable transcript, missing session file: terminal carries nothing; silent.
- Malformed block: `reportInvalid`, shown as `回報格式錯誤`; never an error frame.
- Posting failure: `post_failed` with ≤ 500-character detail, nothing recorded, button re-enabled.
- Unwritable posted-reports file: posting still replies `ok: true`; the id is kept in memory for the agent's lifetime and the write error is logged.

**Acceptance criteria**

- agent tests: parsing table from host-agent "Session report in snapshots" (block checks example), comment body equals session-report "full comment body" example, `post-report` scenarios (stale, second press, failure, concurrent same id runs the tool once).
- worker tests: inbox membership, posting label table, decision send frame, hand-off create frames.
- `demo/run.sh check` passes with mock terminals carrying review, posted, none and invalid reports, and README/docs screenshots regenerated with `--docs` if the panel layout changes.
- Manual: in one real session tied to an issue, run the skill, see the row, press 「貼到 issue」, see the comment on the issue.

**Scope boundaries**

- In scope: skill file, setup doc step, agent reader and action, protocol, dashboard UI, demo data, tests.
- Out of scope: hub storage, hook installation, any change to `issuePrompt`, issue view (issue-tracker) behavior.

## Risks / Trade-offs

- [Claude forgets the block] → `reportInvalid`/missing report is visible on the row; measure how often over real use before adding a hook.
- [Routing misjudged as `posted` with a number] → conservative rule in the skill; the owner can still edit or delete the comment on the issue.
- [Unposted `review` report is invisible to the next session] → reminder on 「接手」 and the inbox listing.
- [Transcript format is undocumented] → as with recaps, every parse failure means "no report", never an error; tests pin the observed shape.
- [Comment format drift between skill and agent] → spec example used by an agent test; the skill quotes the same example.
