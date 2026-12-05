## Context

`create` always runs `hc run … -- /bin/zsh -lc 'exec claude "$@"' csr [-n <name>] [<prompt>]`, and the whole system recognises sessions only by herdr-core's `agent` field being `claude-code`: the dashboard list (`listedRows` in worker/src/dashboard/model.ts), the issue view's session links (worker/src/dashboard/issues.ts), the host agent's target check and session cap (`handleCmd` in agent/src/allowlist.ts).

Measured 2026-12-05 with herdr-core 0.1.23: terminals started with `hc run` running `codex` or `gemini` report `agent: null` and `status: null`, also after Codex reaches its input prompt. `hc ls --json` records carry `address, agent, cwd, state, status, turn, where` and no labels; `hc get --json` carries `labels`; `hc ls --label K=V` filters by label. Codex 0.x on this Mac rejects `--no-daemon`; `gemini` lives under nvm and is not on the login-shell PATH.

## Goals / Non-Goals

**Goals:**

- Per-computer list of launch options and a default, kept in `agent.json` (mode 600, already enforced).
- The page picks an option by id only; argv never leaves the host.
- Sessions started with a non-Claude option are listed and can be watched, prompted, sent keys, interrupted and closed from the dashboard.
- Existing installs without the new keys behave exactly as today.

**Non-Goals:**

- Status or "needs input" detection for non-Claude CLIs (herdr-core gives none); no answer card for them.
- Listing non-Claude CLIs the owner started by hand in Herdr (they carry no `csr.launcher` label).
- Choosing the CLI for the issue view's ▶ (stays Claude Code).
- Per-option extra settings beyond argv (environment, working directory, prompt flag).
- Changing launch options from the dashboard.

## Decisions

### Launch options live in agent.json and only ids cross the wire

`agent.json` gains `launchers: [{ id, label, argv }]` (at most 8; id `^[a-z0-9-]{1,32}$`, unique; label 1–32 characters without control characters; argv 1–16 non-empty strings without NUL) and `defaultLauncher` (an id from the list). When `launchers` is absent the list is the built-in `[{ id: "claude", label: "Claude Code", argv: ["claude"] }]` and the default is `claude`. Invalid config is fatal at start, like the existing checks in `loadConfig`. Alternative rejected: options in the Worker's config — the page would then send argv to the host, widening what a compromised Worker can run.

### Claude options keep the fixed claude script

An option whose `argv[0]` is `claude` or ends in `/claude` is a Claude option. It runs `/bin/zsh -lc 'exec claude "$@"' csr <argv[1..]…> [-n <name>] [<prompt>]`, so the built-in option produces today's argv exactly. herdr-core recognises these as `claude-code`, so they get status, answer cards and issue prompts with no label. Alternative rejected: a generic path for Claude too — it would lose `-n` naming and the issue prompt.

### Other options are tagged with herdr-core labels

A non-Claude option runs `hc run --bg --json --no-parent --cwd <dir> [--label herdr.space=<id>] --label csr.launcher=<id> [--label csr.name=<name>] -- /bin/zsh -lc 'exec "$@"' csr <argv…>`. The label is the only durable way to know what a terminal is: herdr-core reports no `agent` for it, and labels survive host-agent restarts. Alternative rejected: matching the foreground argv of every terminal — one `hc get` per non-Claude terminal on every snapshot, and the owner chose label-only recognition.

### Tagged terminals found with label-filtered ls

When building a snapshot or checking a target, the agent runs `hc ls --json` plus, for each configured non-Claude option, `hc ls --json --label csr.launcher=<id>`. A terminal from a filtered list is "tagged" with that id. Its name comes from `hc get --json` labels `csr.name`, fetched only for tagged terminals during snapshot builds. Built-in-only configs make no extra calls.

### launcher_not_allowed error code

A `create` whose `launcher` is not a string matching an id in the host's list is refused with the new `ErrorCode` `launcher_not_allowed` before any `hc get` or `hc run`. `create` with `issue` and a non-Claude option is refused the same way, since only Claude takes the issue prompt.

### Snapshot carries the host's options

`SnapshotFrame` gains `launchers: { id, label }[]` and `defaultLauncher: string`. The hub copies both into the stored snapshot; `Terminal` gains optional `launcher` (the id) for tagged terminals. Status frames do not carry options.

## Implementation Contract

**Config** (`~/.config/claude-session-remote/agent.json`):

```json
{
  "launchers": [
    { "id": "claude", "label": "Claude Code", "argv": ["claude"] },
    { "id": "claude-opus", "label": "Claude Opus", "argv": ["claude", "--model", "opus"] },
    { "id": "codex", "label": "Codex", "argv": ["codex"] }
  ],
  "defaultLauncher": "claude"
}
```

Validation failures stop the agent with a message naming the field (e.g. `launchers[2].id must match ^[a-z0-9-]{1,32}$`). `defaultLauncher` without `launchers` refers to the built-in list.

**Protocol** (shared/protocol.ts):

- `CmdFrame.launcher?: string` — forwarded by the hub only when it is a string.
- `SnapshotFrame.launchers?: { id: string; label: string }[]`, `SnapshotFrame.defaultLauncher?: string`.
- `Terminal.launcher?: string`.
- `ErrorCode` adds `launcher_not_allowed`.

**Host agent behaviour:**

- Target check: allowed when `target` matches `^t[0-9a-z]+$` and the terminal is live and local and either has `agent` `claude-code` or is tagged with a configured non-Claude id. Everything else stays `target_not_allowed`.
- Session cap counts both kinds; the limit stays `LIMITS.maxClaudeSessions` (40).
- `create`: `launcher` absent → `defaultLauncher`, except with `issue`, where absent means the built-in Claude script. Working directory and `herdr.space` are taken from the target exactly as today (`foreground.cwd` when its argv[0] ends in `claude`, else `cwd`).
- Snapshot and status records for tagged terminals carry `launcher: <id>` and `name` from `csr.name` when set; their `agent` is `""` and `status` `""` as herdr-core reports.
- `send`, `key`, `interrupt`, `read`, `watch`, `close`, `issues`, `spectra`, `spectra-doc` act on tagged terminals with the same `hc` calls as on Claude ones.

**Dashboard behaviour:**

- Listed rows: `agent === "claude-code"` or `launcher` set. Tagged rows show status `?` (empty status, as today's pill does) and the option's label next to the host in the row's second line.
- Create form: an agent select appears when the chosen host advertises more than one option; it lists that host's options in config order, preselects its `defaultLauncher`, rebuilds when the host select changes, and the chosen id is sent as `launcher`. With one option no select is shown and no `launcher` is sent.
- Issue view: ▶ sends no `launcher`; session links in the issue view include tagged rows.

**Acceptance:** agent tests for config validation, the argv built for built-in, Claude-with-arguments and Codex options, tagged target checks, `launcher_not_allowed`, cap counting and snapshot fields; hub test that `launchers`/`defaultLauncher` survive storage and `launcher` is forwarded; dashboard model tests for listing tagged rows and the select's options/default; `demo/run.sh check` passes with a mock host advertising two options.

**Out of scope:** status detection for non-Claude CLIs, recognising untagged CLIs, remembering the last chosen option in the browser.

## Risks / Trade-offs

- [Risk] A non-Claude CLI stops at a first-run screen (trust folder, terms) that the owner cannot see as "needs input" → the row's status is `?`; the owner opens the live screen and answers with keys. Documented in README.
- [Risk] A CLI not on the login-shell PATH (e.g. gemini under nvm) exits at once → the owner writes an absolute path in `argv`; setup.md says so. The finished terminal disappears from the list on the next snapshot.
- [Risk] Extra `hc ls --label` calls per snapshot → bounded by the number of configured non-Claude options (≤ 8); none for the default config.
- [Trade-off] `interrupt` on a program that reports no status sends ctrl+c (herdr-core behaviour), which may quit some CLIs → accepted; the dashboard shows the result text.
- [Trade-off] A label-tagged terminal the owner later reuses for something else stays listed until it ends → acceptable for a personal tool.

## Migration Plan

1. Deploy the Worker first: the page and hub accept snapshots with or without options.
2. Update each host agent; with no new keys it advertises only the built-in option and the page shows no select.
3. Add `launchers` to a host's `agent.json` and restart its agent to offer more options.
Rollback: remove the keys (or revert the agent); tagged terminals then stop being listed and become unreachable from the dashboard, but keep running in Herdr.

## Open Questions

(none)
