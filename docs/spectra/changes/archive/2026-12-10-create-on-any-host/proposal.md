## Why

A new session can only start on a host that already has a live session in the same workspace group, because `create` needs a sibling terminal on that host to borrow its directory. When a workspace lives on one machine only, or its Herdr names differ between machines, the form offers no host choice, so the owner cannot start work for that project on another computer from the dashboard. The issue view's ▶ has the same limit: it always starts on the host the view was opened from.

## What Changes

- `create` accepts a `cwd` instead of a `target`: the host agent starts the session in that directory after checking it is an absolute path to an existing directory under the agent user's home directory (after resolving symlinks), replying `cwd_not_allowed` otherwise. A `create` carrying both `target` and `cwd` is refused.
- The hub forwards `cwd` on `create` only when it is a string.
- The workspace group's "＋" form lists every online host (A→Z). For a host with a row in the group it keeps today's behavior (sibling `target`). For a host without one it shows a directory field, prefilled with the Claude Code directory (`dir`) of the group's first row, else its `cwd`, and sends `cwd`.
- The issue view gains a host select (every online host, the view's host preselected) and, when another host is chosen, a directory field prefilled with the issue list's repository root; ▶ then sends `create` with `cwd` to the chosen host.
- A session started with `cwd` carries no `herdr.space` label (there is no sibling to copy it from).
- Snapshots carry each Claude Code terminal's own working directory as `dir` (the directory `create` would use beside it). `hc ls` reports only the terminal's shell directory, which differs when Claude Code was started elsewhere: in the live check on 2026-12-10 the myAgent session's `cwd` was `/Users/yungfuyen/git/pts/newssite` while Claude Code ran in `/Users/yungfuyen/git/sideproject/myAgent`, so the form prefilled the wrong directory.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `host-agent`: `create` may name a directory instead of a sibling target, with path checks and a new `cwd_not_allowed` error; the target check no longer applies to a `create` that carries `cwd`. Snapshots carry a Claude Code terminal's own directory as `dir`.
- `relay-hub`: command routing forwards a string `cwd` field.
- `session-dashboard`: the create form offers every online host and a directory field for hosts without a row in the group.
- `issue-tracker`: starting a session for an issue can target another online host with a directory.

## Impact

- Affected specs: `host-agent`, `relay-hub`, `session-dashboard`, `issue-tracker`
- Affected code:
  - shared/protocol.ts (`CmdFrame.cwd`, `Terminal.dir`)
  - agent/src/terminals.ts (copy `dir` into the snapshot terminal)
  - agent/src/allowlist.ts (`create` without target, directory checks)
  - agent/src/main.ts or wherever the home directory is supplied to the allowlist
  - worker/src/hub.ts (forward `cwd`)
  - worker/src/dashboard/model.ts (`createHostsFor`, new create-target helper)
  - worker/src/dashboard/main.ts (create form, issue view start)
  - worker/public/index.html (directory field, issue view host select)
  - agent/test, worker/test (new and updated tests)
