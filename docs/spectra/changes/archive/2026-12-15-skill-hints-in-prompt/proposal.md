## Why

The dashboard's prompt box already sends `/skill-name args` to a Claude Code session, but the owner has to remember which skills and slash commands that session can use. Claude Code shows them when `/` is typed in the terminal; the dashboard shows nothing, so on a phone the owner guesses names or opens the terminal view to look.

## What Changes

- New host-agent action `skills`: for a live local Claude Code target, the agent resolves the session directory as `spectra` does and lists the skills and slash commands that session can invoke — personal (`~/.claude/skills`, `~/.claude/commands`), project (`<dir>/.claude/skills`, `<dir>/.claude/commands`) and enabled plugins' skills and commands — each with its invocation name, description, argument hint and source. It reads only those folders' `SKILL.md` / `*.md` front matter plus the plugin registry and settings files needed to know which plugins are enabled.
- `skills` added to the action allowlist (`shared/protocol.ts` `ACTIONS`) with a dashboard result timeout in `LIMITS`; the hub needs no new field because `skills` carries only `target`.
- Dashboard prompt box: typing `/` at the start of the prompt opens a suggestion list filtered by the typed name; arrow keys / Enter / Tab or a tap fill `/<name> ` into the box without sending.
- Dashboard skill panel: a 「Skills」 button beside the prompt box opens a browsable, filterable list of the same entries grouped by source; picking one fills the prompt box without sending.
- The list is fetched once per selected session on first use and cached for the page's life, with a refresh control in the panel.

## Non-Goals (optional)

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `host-agent`: action allowlist gains `skills`; new requirement listing the skills and slash commands a session's Claude Code can invoke.
- `session-dashboard`: prompt box gains `/` autocomplete and a skill panel that fill the prompt box from the `skills` result.

## Impact

- Affected specs: host-agent, session-dashboard
- Affected code:
  - shared/protocol.ts (ACTIONS, LIMITS)
  - agent/src/skills.ts (new scanner with an injectable file-system interface)
  - agent/src/allowlist.ts (dispatch `skills`)
  - agent/test/skills.test.ts, agent/test/allowlist.test.ts
  - worker/src/dashboard/skills.ts (new pure logic: matching, ordering, prompt fill)
  - worker/src/dashboard/main.ts, worker/public/index.html, worker/public/style.css (autocomplete list and panel)
  - worker/test/skills.test.ts, registered in worker/package.json, worker/vitest.config.ts and worker/tsconfig.dashboard.json
- No new dependency; no change to the hub's forwarding code.
