## Why

From the phone the owner can watch and drive existing Claude Code sessions but cannot start a new one; starting one means walking to the computer and opening a tab in that Herdr space. The owner asked for "new session in a workspace" from the dashboard, preferring that the new session land in the same Herdr desktop space when that is technically possible, and then asked for closing a session from the dashboard as part of the same change.

## What Changes

- A first, time-boxed experiment on the MacBook settles how a new session is started: whether `hc run` with the `herdr.space` label of an existing terminal makes Herdr desktop show it in that space, whether the session gets the owner's login `PATH`, and what `hc run --bg --json` prints. Its findings are recorded in this change's design before any code is written.
- The host agent gains one action, `create`. The browser names an existing live local Claude Code terminal (`target`) and an optional session name (`text`); the agent starts `claude` (with `-n <name>` when given) in that terminal's working directory, copying its Herdr space label when the experiment shows that works. The browser never supplies a path, a program or arguments.
- The agent refuses `create` when the host already has `LIMITS.maxClaudeSessions` live Claude Code terminals, with a new error `session_limit`.
- The host agent gains a second action, `close`: for a live local Claude Code terminal it runs `hc kill` then `hc rm`, which ends the whole Herdr tab (shell included), as the experiment confirmed.
- The dashboard offers a "＋" on each workspace group header (workspace grouping only). It asks for an optional name and, when the group has sessions on more than one online host, which host. It shows `建立中…`, then selects the new session when it appears, or shows the error code.
- The session panel gains a 關閉 button that needs two taps within 3 seconds, like 中斷; on success the panel closes and the list shows `已關閉`.

## Non-Goals (optional)

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `host-agent`: the action allowlist gains `create` and `close` and the `hc run`, `kill` and `rm` subcommands; new requirements define how a session is created beside an existing one and how one is closed.
- `session-dashboard`: new requirements for creating a session from a workspace group and for closing the selected session.

## Impact

- Affected specs: `host-agent`, `session-dashboard`. `relay-hub` is unchanged because the hub already forwards `action`, `target` and `text`.
- Affected code: shared/protocol.ts (`ACTIONS`, `ErrorCode`, `LIMITS`), agent/src/hc.ts (`run` with a fixed argv, `kill`, `rm`), agent/src/allowlist.ts (`create` and `close` handling), agent tests, worker/src/dashboard/model.ts and worker/src/dashboard/main.ts, worker/public/index.html, worker/public/style.css, worker tests, README.md.
- Rollout: Worker deploy, and the agent code copied to the macmini with both launchd agents restarted.
