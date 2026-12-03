## Why

The owner tracks work as GitHub/GitLab issues and already uses the `gl-issues` Claude Code mod (`~/.claude/plugins/marketplaces/claude-mod-gl-issues`) to see assigned issues by board status, jump to the Claude session working on one, and start a new session for one. That panel only exists inside a local Claude Code window; from the phone dashboard the owner can see sessions but not which issue each one serves or what is still waiting to be picked up.

## What Changes

- Host agent gains a read-only action `issues`: for a live Claude Code target, it finds the target's git repository root, picks `gh` (origin on github.com) or `glab` (anything else), lists the open issues assigned to the owner, reads the `## Issue 狀態` board from the repository's `CLAUDE.md` (default board otherwise), and replies with the root, provider, board and the issues each tagged with its status label.
- Host agent's `create` accepts an optional positive integer `issue`; with it the new Claude Code session starts with a fixed, agent-generated first prompt asking Claude to read that issue (and its comments) with the matching CLI, summarise it, and stop. The browser cannot supply the prompt text.
- New error code `issues_failed` for git/`gh`/`glab` failures, timeouts and unparseable output.
- Hub forwards a numeric `issue` field of browser `cmd` frames to the agent.
- Dashboard: the session panel gets an Issues button that opens an issue view for that session's project — status groups (last status collapsed by default), each issue linking to its web page, the sessions on the same host and project that mention the issue (click to select), and a ▶ button that creates a session named `#<id> <title>` with `issue` set and selects it.

## Capabilities

### New Capabilities

- `issue-tracker`: listing the owner's assigned issues for a session's project in the dashboard, mapping them to sessions, and starting a session for an issue

### Modified Capabilities

- `host-agent`: action allowlist gains `issues`; `create` gains the optional `issue` field and its fixed first prompt
- `relay-hub`: command routing forwards the `issue` field

## Impact

- Affected specs: new `issue-tracker`; modified `host-agent`, `relay-hub`
- Affected code:
  - shared/protocol.ts (action list, `issue` field, `issues_failed`, limits, issue/board types)
  - agent/src/allowlist.ts (`issues` dispatch, `create` with `issue`)
  - agent/src/hc.ts (`create` takes an optional first prompt)
  - agent/src/issues.ts (new: git/gh/glab runner, board parsing, issue mapping, first prompt)
  - agent/src/main.ts (wires the tool runner)
  - worker/src/hub.ts (forward `issue`)
  - worker/src/dashboard/issues.ts (new: grouping, session matching, session name)
  - worker/src/dashboard/main.ts, worker/public/index.html, worker/public/style.css (issue view)
  - README.md (security model: the agent now runs `git`, `gh`, `glab` read-only in session folders)
- Tests: agent/test/issues.test.ts, agent/test/allowlist.test.ts, agent/test/hc.test.ts, worker/test/hub.test.ts, worker/test/issues.test.ts
- Runtime dependency on the hosts: `gh` and/or `glab` installed and logged in for the owner's login shell
