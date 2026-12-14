## Why

Handing work from one Claude Code session to the next already happens through the issue: a session started for an issue reads its comments (`issuePrompt` in `agent/src/issues.ts`), and the owner reads them plus git state. What is missing is a fixed shape for what a session leaves behind, and a place on the dashboard where the owner sees, across hosts, which sessions finished, which are stuck, and which wait for a decision — the two pieces that make the dashboard usable as a personal workflow tool.

## What Changes

- A report convention, shipped as a Claude Code skill in this repo: when a session tied to an issue finishes, gets stuck, or needs the owner's decision, Claude ends its last message with one fenced `csr-report` JSON block (`issue`, `summary`, `commits`, `verification`, `blockers`, `decisions`, `post`).
- Routing by content: a report with no numbers, measurements or statistics is posted by Claude itself as an issue comment (`post: "posted"`, with the comment URL); any other report, or one Claude is unsure about, is marked `post: "review"` and waits for the owner.
- The host agent reads the latest `csr-report` block from each Claude Code transcript, the same way it reads recaps, and puts it on the terminal in snapshots.
- A new agent action `post-report`: the owner presses 「貼到 issue」 on a `review` report and the agent posts that report as a comment with `gh` or `glab`, building the body itself from the report it read; the browser sends only which report.
- Dashboard: the report on session rows and in the panel; an inbox section listing `review` reports not yet posted and open `decisions` (each decision option answers by sending its text to the session); a 「接手」 button that starts a session for the report's issue on a chosen host, with a reminder when the report is still unposted.
- No storage in the hub: the issue comment is the durable record and the handoff content.

## Capabilities

### New Capabilities

- `session-report`: the `csr-report` block format, when Claude writes it, the `posted`/`review` routing rule, and the issue comment format shared by Claude and the agent.

### Modified Capabilities

- `host-agent`: reports in snapshots; the `post-report` action, its allowlist entry and its fixed `gh`/`glab` argv.
- `session-dashboard`: report on rows and panel; the inbox; answering a decision; 「貼到 issue」; 「接手」.

## Impact

- Affected specs: `session-report` (new), `host-agent`, `session-dashboard`.
- Affected code: shared/protocol.ts, agent/src/recap.ts (or a new agent/src/report.ts beside it), agent/src/agent.ts, agent/src/issues.ts, worker/src/dashboard/model.ts, worker/src/dashboard/main.ts, a new skill under skills/csr-report/, docs/setup.md, demo mock data.
- The hub forwards `post-report` like other actions (report id in `text`), so worker/src/hub.ts needs no routing change.
- New outward side effect: the agent can now write an issue comment, only on the owner's press and only with a body it built from the transcript.
