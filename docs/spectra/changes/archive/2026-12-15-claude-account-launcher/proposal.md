## Why

The owner has more than one Claude account (for example a personal subscription and a work account). Every session the dashboard starts runs `claude` with the default config folder `~/.claude`, so all sessions use whichever account is logged in there. The owner wants to choose the account when starting a session.

## What Changes

- A Claude launcher in the host's `agent.json` may name a `configDir`: the Claude Code config folder of another account (for example `~/.claude-work`). Each such folder is logged in once by the owner, outside the dashboard.
- Starting a session with that launcher runs `claude` with `CLAUDE_CONFIG_DIR` set to that folder; the owner picks it from the existing agent select of the create form (for example `Claude Code（公司）`).
- When a Claude launcher's config folder has no `csr-report` skill, the agent logs a warning with the install command at start, and the create form shows a notice when that launcher is chosen, since sessions of that account would never write a report.
- The recap, session report and "session still running" lookups that read `~/.claude` today also look in each configured `configDir`, so sessions of every account show recaps and reports.

## Non-Goals

- No account select separate from the launcher select, and no dashboard change.
- No login or credential handling by the agent or dashboard: the owner logs each folder in by hand.
- The skill list (`skills`) keeps reading `~/.claude` only.
- No display of which account a running session uses.
- Issue sessions (▶ in the issue view) keep using the built-in `claude` launcher.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `host-agent`: launchers accept `configDir`; create and the recap/report lookups use it; each Claude launcher reports whether its folder has the `csr-report` skill.
- `session-dashboard`: the create form warns when the chosen launcher's folder lacks the `csr-report` skill.

## Impact

- Affected specs: host-agent, session-dashboard
- Affected code: agent/src/launchers.ts, agent/src/hc.ts, agent/src/recap.ts, agent/src/main.ts, agent/test/launchers.test.ts, agent/test/hc.test.ts, agent/test/recap.test.ts, shared/protocol.ts, worker/src/dashboard/main.ts, worker/src/dashboard/model.ts, worker/public/index.html, worker/public/style.css, worker/test (create form test), demo/mock-agent.mjs, demo/check.mjs
- Setup per host (owner): create and log in the folder once with `CLAUDE_CONFIG_DIR=~/.claude-work claude` then `/login`; copy any hooks or settings wanted from `~/.claude/settings.json`; add the launcher to `agent.json`; restart the agent. Hosts updated: macbook, macbook2, macmini.
