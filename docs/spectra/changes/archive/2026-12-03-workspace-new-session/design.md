## Context

Herdr desktop (`dev.herdr.app`) tabs are herdr-core terminals running `/bin/zsh -l`, with Claude Code as the foreground program. `hc get --json t4w` on 2026-12-03 showed labels `herdr.space`, `herdr.tab` and `where` (`myAgent / 1`), `keep: true`, and `foreground: { argv: ["claude"], cwd: "/Users/…/myAgent" }` while the terminal's own `cwd` was a different directory. The `herdr` CLI talks to a separate Herdr server whose `workspace list` does not match those spaces, so it cannot open a tab there. The host agent (agent/src/allowlist.ts `handleCmd`) allows only `list`, `read`, `send`, `key`, `interrupt`, `watch`, `unwatch`, and agent/src/hc.ts allows only the `ls`, `events`, `get`, `read`, `send`, `keys`, `interrupt` subcommands. The agent runs under launchd with `PATH=/usr/bin:/bin:/usr/sbin:/sbin`. The hub (worker/src/hub.ts) forwards `action`, `target`, `text` and `key` unchanged.

## Goals / Non-Goals

**Goals:**

- Close a Claude Code session, ending its whole Herdr tab, from the dashboard.
- Start a new Claude Code session from the dashboard, in the same directory (and, if possible, the same Herdr space) as an existing session the owner picked through a workspace group.
- Keep the agent's guarantee that the browser cannot run an arbitrary program, argument or path.

**Non-Goals:**

- Creating a session in a workspace that has no live Claude Code session on that host.
- Choosing a directory, model, permission mode or any other `claude` flag from the browser.
- Sending a first prompt as part of `create`; the owner uses the existing prompt box once the session is selected.
- Closing only Claude while keeping the tab's shell; closing a non-Claude terminal.
- Opening a tab through Herdr desktop's own mod API or the `herdr` CLI.

## Decisions

### Experiment first, then pick the start mechanism

Task 1.1 runs, by hand on the MacBook, `hc run --bg --json --no-parent --cwd <dir> --label herdr.space=<space of an existing tab> -- /bin/zsh -lc 'exec claude -n "$1"' csr <name>` and records: whether Herdr desktop shows the terminal in that space and sets `where`; whether `herdr.tab` is also needed; the new session's `PATH` (from `echo $PATH` in a plain `/bin/zsh -lc` run); the exact `hc run --bg --json` output shape; and how long until its status leaves starting. The test terminal is killed and removed afterwards. If the space label does not place the session in Herdr desktop, the agent omits Herdr labels and the session appears only in the dashboard, grouped by its `cwd`. The experiment's result is written into this design under "Experiment result" before task 1.2 starts.

### The browser names a sibling session, never a path

`create` reuses `target`: the agent re-resolves it exactly like `read` (local address pattern, `agent` `claude-code`, `state` `live`), then reads it with `hc get --json` and uses `foreground.cwd` when the foreground program is `claude`, else the terminal's `cwd`. Alternative considered: a configured directory list in agent.json — rejected because it adds configuration the owner must maintain and is not needed when every workspace with a session already has a directory.

### Fixed argv through a login shell

The agent runs `hc run --bg --json --no-parent --cwd <cwd> [--label herdr.space=<id>] -- /bin/zsh -lc 'exec claude "$@"' csr [-n <name>]`. The login shell gives the session the owner's normal `PATH` (launchd's `PATH` lacks `~/.local/bin`). The name is passed as a separate argv element and reaches `claude` through `"$@"`, never through string interpolation, so it cannot inject shell syntax. The script string is a constant in agent/src/hc.ts.

### Name rule

`text` is optional for `create`; when present it SHALL be 1–64 characters with no control characters (the existing `FORBIDDEN_CONTROL` set plus tab and newline). Empty or absent means no `-n`.

### Session cap

`LIMITS.maxClaudeSessions = 40`. Estimate: 22 live Claude Code terminals measured on the MacBook on 2026-12-03, so 40 leaves headroom for normal use while stopping a runaway loop of creates. Refusal uses the new error code `session_limit`.

### Dashboard entry on workspace groups only

The "＋" button appears on workspace group headers only, because host and status groups do not identify one directory. The sibling is the first row of that group, in the current sort order, on the chosen host; rows of offline hosts are not eligible. When eligible rows exist on two hosts the form shows a host select. `siblingFor(group, host)` and `createHostsFor(group)` live in worker/src/dashboard/model.ts so they are testable with `node --test`.

### Closing ends the whole tab with kill then rm

The owner chose to end the entire Herdr tab rather than only Claude. `close` re-resolves `target` like `read`, then runs `hc kill --json <t>` and `hc rm --json <t>`. The experiment showed `kill` returns with the terminal already `finished` even when Herdr set `keep: true`, and that removing it closes the Herdr tab. Any session that passes the target check can be closed, not only ones created from the dashboard; the two-tap confirmation guards against mistakes. Alternative considered: `hc interrupt` twice or `/exit` to end only Claude — rejected by the owner. Because the status stream reports a killed terminal only as `finished` and never reports its removal, the agent sends a fresh snapshot after every successful `close` (and `create`), found during the local check of task 3.2.

## Implementation Contract

**Behavior.** On the dashboard, under workspace grouping, each group header with at least one session on an online host shows "＋". Pressing it opens an inline form with an optional name field (max 64), a host select when needed, and 建立 / 取消 buttons. 建立 sends `{ action: "create", host, target: <sibling address>, text?: <name> }`, shows `建立中…`, and on `ok` selects `data.address` on that host once the address is listed (the panel opens immediately and shows `已結束` until the snapshot or status frame arrives). On failure it shows the error code next to the form.

**Interface.**

- `shared/protocol.ts`: `ACTIONS` adds `"create"`; `ErrorCode` adds `"session_limit"`; `LIMITS.maxClaudeSessions = 40`; `LIMITS.maxSessionNameChars = 64`.
- `agent/src/hc.ts`: `HC_SUBCOMMANDS` adds `"run"`; `Hc.create(cwd: string, name: string | undefined, space: string | undefined): Promise<{ address: string }>` builds the fixed argv above; `HC_SUBCOMMANDS` also adds `"kill"` and `"rm"`, with `Hc.close(target): Promise<unknown>` running `kill --json <t>` then `rm --json <t>`.
- `agent/src/allowlist.ts`: `create` validates `target` like other actions, validates `text` with `isAllowedSessionName`, counts live local `claude-code` terminals from the same `hc ls` call and refuses at or above the cap, then calls `hc.get` and `hc.create`; result `data` is `{ address }`. `close` validates `target` the same way and calls `hc.close`.
- `worker/src/dashboard/model.ts`: `createHostsFor(group: Group): string[]` (online hosts with a row in the group, A→Z), `siblingFor(group: Group, host: string): Row | undefined` (first row of that host in the group's order), and `createFeedback(r: ResultFrame): Feedback` (`已建立` on success, else the error code with detail as `actionFeedback` does).

On the session panel, a 關閉 button next to 中斷 needs a second tap within 3 seconds (label 再按一次關閉); it sends `{ action: "close", host, target }`, shows `關閉中…`, and on `ok` deselects the session, returns to the list and shows `已關閉 <label>` above it; on failure the panel stays and shows the error code.

**Failure modes.** Bad target → `target_not_allowed`; bad name → `text_not_allowed`; cap reached → `session_limit`; `hc run`, `hc kill` or `hc rm` non-zero, timeout or unparseable output → `hc_failed` with detail; if `kill` succeeds and `rm` fails the terminal is left finished and the error is reported. No partial retries; a failed create starts nothing or leaves at most one terminal that `hc` itself reported.

**Acceptance.** `cd agent && npm test` with new cases named after the spec scenarios; `cd worker && npm run typecheck && npm test`; after rollout the owner creates and closes a session from the phone and sees it selected, and (if the experiment succeeded) in the Herdr desktop space.

**Scope.** In: protocol, agent hc wrapper and allowlist, dashboard model/UI, README, rollout to both hosts. Out: hub, Access, launchd plist, Herdr desktop mods.

## Risks / Trade-offs

- [Anyone past Access can now start processes on the hosts] → only `claude`, only in a directory an existing session already uses, capped at 40; sessions start without auto-accept modes, so tool use still asks for approval.
- [`zsh -l` sources the owner's dotfiles] → this is the same shell Herdr desktop tabs run; documented in README.
- [Space label may not be honoured or may confuse Herdr desktop] → the experiment decides; fallback omits labels.
- [A mistaken close ends a session the owner wanted] → two taps within 3 s; Claude's conversation can still be resumed with `claude --resume` in that directory.
- [Login shell startup is slow] → `hc run --bg` returns at once; the dashboard waits for the status frame.

## Experiment result

Run on the MacBook on 2026-12-03 with hc 0.1.22, `hc` started with launchd's environment (`env -i HOME=… PATH=/usr/bin:/bin:/usr/sbin:/sbin`), and confirmed by the owner looking at Herdr desktop:

- **Space placement works with `herdr.space` alone.** `hc run --bg --json --no-parent --cwd <dir> --label herdr.space=<space of t4w> -- /bin/zsh -lc 'exec claude "$@"' csr -n csr-probe-a` produced terminal `t55`; within about 4 s Herdr set `where` to `myAgent / 2`, and the owner saw it as the second tab of the `myAgent` space. `herdr.tab` was not needed (Herdr did not add one). Herdr also set `keep: true` on it.
- **Output shape.** `hc run --bg --json` printed `{"address":"t55","agent":"zsh","cwd":"…","state":"live","turn":0}`; `address` is the field to return.
- **PATH.** A `/bin/zsh -lc` started this way had the owner's full login `PATH` (Homebrew, `~/.local/bin`, …), and `command -v claude` found `~/.local/bin/claude`.
- **Start time.** `hc ls` listed it as `agent: claude-code` with a status about 4–6 s after `hc run` returned. In a never-trusted directory the status was `blocked` with msg `trust this folder`; a sibling's directory is already trusted, so that prompt is not expected there.
- **Closing.** `hc kill --json t55` returned with `state: "finished"`, `reason: "killed"` (not replaced by a shell despite `keep: true`), and `hc rm --json t55` printed `{"removed":"t55"}`; the owner saw the tab disappear from Herdr desktop.
- Every probe terminal (`t53`, `t54`, `t55`) was removed; `hc ls --all` lists none of them.

**Chosen mechanism.** The agent copies only the sibling's `herdr.space` label (`--label herdr.space=<id>`), and omits the flag when the sibling has no such label. Closing a session is `hc kill --json <t>` followed by `hc rm --json <t>`.
