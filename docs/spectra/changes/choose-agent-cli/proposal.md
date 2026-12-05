## Why

New sessions started from the dashboard always run Claude Code. The owner also uses other agent CLIs (Codex, Gemini) and wants to pick which one a new session runs, with a default chosen per computer. herdr-core 0.1.23 does not recognise those CLIs: their `agent` and `status` fields are empty (measured 2026-12-05 by starting `codex` and `gemini` with `hc run`), so today they would neither appear in the dashboard nor be accepted as targets.

## What Changes

- Each computer's `agent.json` can list launch options (`launchers`: id, label, argv) and a `defaultLauncher`. Without them the only option is Claude Code, exactly as today.
- The host agent advertises the options' ids and labels (never their argv) in its `snapshot` frames; the hub stores and relays them.
- `create` accepts an optional `launcher` id. The host agent looks it up in its own config; the page can only pick an id, never a program or argument. An unknown id is refused with the new error `launcher_not_allowed`.
- A Claude option (argv[0] is `claude`) still starts through `/bin/zsh -lc 'exec claude "$@"' csr …`, with its extra arguments placed before the name and prompt. Any other option starts through `/bin/zsh -lc 'exec "$@"' csr <argv…>` and is tagged with the herdr-core labels `csr.launcher=<id>` and, when named, `csr.name=<name>`.
- Terminals tagged with a configured `csr.launcher` become valid targets alongside `claude-code` terminals, count toward the session cap, and are reported with a `launcher` field and their `csr.name` as name.
- The dashboard lists those terminals (status shown as unknown), and the create form shows an agent select for the chosen host, preselecting that host's default.
- Starting a session for an issue keeps using Claude Code.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `host-agent`: launch options in config, target check and session cap include tagged terminals, `create` takes a `launcher`, snapshots carry the options and the `launcher` field.
- `relay-hub`: the stored and relayed snapshot keeps the host's launch options; `create` forwards `launcher`.
- `session-dashboard`: tagged terminals are listed; the create form offers an agent select with the host's default.

## Impact

- Affected specs: `host-agent`, `relay-hub`, `session-dashboard`
- Affected code:
  - Modified: agent/src/main.ts, agent/src/hc.ts, agent/src/allowlist.ts, agent/src/agent.ts, agent/src/terminals.ts, shared/protocol.ts, worker/src/hub.ts, worker/src/dashboard/model.ts, worker/src/dashboard/main.ts, worker/src/dashboard/issues.ts, worker/public/index.html, README.md, docs/setup.md, demo/mock-agent.mjs
  - New: agent/src/launchers.ts
- Tests: agent/test (config, allowlist, hc, connection), worker/test (create, grouping, hub)
- Config: optional new keys in each computer's `~/.config/claude-session-remote/agent.json`; no change needed for existing installs.
