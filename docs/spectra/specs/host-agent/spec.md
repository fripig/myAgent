# host-agent Specification

## Purpose

The host agent runs on each of the owner's computers and is the only process there that touches herdr-core. It connects outbound to the relay hub and turns a small allowlist of actions on that computer's own terminals into `hc` commands, so a compromised web page or Worker cannot obtain a shell.

## Requirements

### Requirement: Outbound connection with reconnect

The host agent SHALL connect to the hub's `/agent` WebSocket with the Access service token headers and its own host's bearer token, and on close or connection failure SHALL retry with exponential backoff starting at 1 second, doubling up to 30 seconds, with ±20% jitter, resetting the backoff after a connection has stayed open for 60 seconds.

#### Scenario: Hub unreachable

- **WHEN** three consecutive connection attempts fail
- **THEN** the waits between attempts are approximately 1 s, 2 s and 4 s (each within ±20%)

---
### Requirement: Action allowlist

The host agent SHALL execute only the actions `list`, `read`, `send`, `key`, `interrupt`, `watch`, `unwatch`, `mouse`, `create`, and `close`, and SHALL answer any other action with `error: "action_not_allowed"`. It SHALL invoke no `hc` subcommand other than `ls`, `events`, `get`, `read`, `send`, `keys`, `interrupt`, `run`, `kill`, `rm`, and `connect`, passing arguments as an argv array, SHALL never pass `--force` to `hc send`, and SHALL invoke `hc run` only with the fixed argv defined in "Create a Claude Code session beside an existing one". Over an `hc connect` connection it SHALL call only the methods `hello` and `terminal.attach`.

#### Scenario: Disallowed action

- **WHEN** the agent receives `{ "type": "cmd", "id": "x", "action": "exec", "text": "ls" }`
- **THEN** it replies `{ "type": "result", "id": "x", "ok": false, "error": "action_not_allowed" }` and runs no `hc` command

#### Scenario: Connect is used only to attach

- **WHEN** the agent opens a watch stream for `t4x`
- **THEN** the only JSON-RPC methods it sends on that `hc connect` connection are `hello` and `terminal.attach`


<!-- @trace
source: term-xterm-stream
updated: 2026-12-03
code:
  - agent/src/attach.ts
  - worker/public/style.css
  - agent/src/watch.ts
  - agent/src/hc.ts
  - worker/public/index.html
  - agent/src/allowlist.ts
  - agent/src/main.ts
  - agent/src/mouse.ts
  - worker/src/dashboard/css.d.ts
  - worker/src/dashboard/screen.ts
  - worker/src/dashboard/main.ts
  - agent/src/agent.ts
  - worker/src/dashboard/model.ts
  - README.md
  - shared/protocol.ts
  - worker/src/hub.ts
  - worker/package.json
tests:
  - agent/test/attach.test.ts
  - agent/test/connection.test.ts
  - agent/test/hc.test.ts
  - agent/test/mouse.test.ts
  - worker/test/hub.test.ts
  - agent/test/fixtures/hc-attach-framed.bin
  - agent/test/watch.test.ts
  - agent/test/allowlist.test.ts
  - worker/test/screen.test.ts
-->

---
### Requirement: Target restricted to live local Claude Code terminals

Before every `read`, `send`, `key`, `interrupt`, `create`, or `close`, the host agent SHALL run `hc ls --json` and SHALL proceed only if `target` matches `^t[0-9a-z]+$` and names a terminal with `agent` equal to `claude-code` and `state` equal to `live`; otherwise it SHALL reply with `error: "target_not_allowed"`.

#### Scenario: Shell terminal refused

- **WHEN** the agent receives a `send` for target `t2` and `hc ls --json` lists `t2` with `agent` `zsh`
- **THEN** it replies with `error: "target_not_allowed"` and does not run `hc send`

#### Scenario: Closing a shell refused

- **WHEN** the agent receives a `close` for target `t2` and `hc ls --json` lists `t2` with `agent` `zsh`
- **THEN** it replies with `error: "target_not_allowed"` and does not run `hc kill` or `hc rm`

#### Scenario: Create beside a shell refused

- **WHEN** the agent receives a `create` for target `t2` and `hc ls --json` lists `t2` with `agent` `zsh`
- **THEN** it replies with `error: "target_not_allowed"` and does not run `hc run`

##### Example: target checks

| target | hc ls entry | Result |
| ------ | ----------- | ------ |
| `t4x` | agent `claude-code`, state `live` | allowed |
| `t2` | agent `zsh`, state `live` | `target_not_allowed` |
| `macmini/t1` | agent `claude-code`, state `live` (seen over the machine link) | `target_not_allowed` |
| `t9z` | not listed | `target_not_allowed` |
| `t4w; rm -rf ~` | (pattern fails) | `target_not_allowed` |


<!-- @trace
source: workspace-new-session
updated: 2026-12-03
code:
  - agent/src/allowlist.ts
  - README.md
  - worker/public/index.html
  - worker/package.json
  - agent/src/agent.ts
  - agent/src/hc.ts
  - worker/public/style.css
  - worker/src/dashboard/model.ts
  - worker/tsconfig.dashboard.json
  - worker/vitest.config.ts
  - shared/protocol.ts
  - worker/src/dashboard/main.ts
  - worker/tsconfig.json
tests:
  - agent/test/hc.test.ts
  - agent/test/allowlist.test.ts
  - agent/test/connection.test.ts
  - worker/test/create.test.ts
-->

---
### Requirement: Key and text limits

For `key`, the host agent SHALL accept only `1` through `9`, `enter`, `esc`, `up`, `down`, `tab`, and `end`, otherwise replying `error: "key_not_allowed"`. For `send`, it SHALL accept text of 1 to 4000 characters containing no control characters other than newline and tab, otherwise replying `error: "text_not_allowed"`.

#### Scenario: Ctrl key refused

- **WHEN** the agent receives a `key` action with key `ctrl+c`
- **THEN** it replies with `error: "key_not_allowed"`

#### Scenario: End key accepted

- **WHEN** the agent receives a `key` action with key `end` for a live `claude-code` terminal `t6`
- **THEN** it runs `hc keys t6 end` and replies `ok: true`

#### Scenario: Escape sequence in prompt refused

- **WHEN** the agent receives a `send` whose text contains the character U+001B
- **THEN** it replies with `error: "text_not_allowed"`


<!-- @trace
source: dashboard-key-set
updated: 2026-12-03
code:
  - README.md
  - shared/protocol.ts
  - worker/public/style.css
  - worker/src/dashboard/model.ts
  - worker/public/index.html
tests:
  - worker/test/feedback.test.ts
  - agent/test/allowlist.test.ts
-->

---
### Requirement: Read output bounds

For `read`, the host agent SHALL run `hc read <target> --lines 160` and SHALL return at most the last 200 lines and at most 64 KiB of its output.

#### Scenario: Long history

- **WHEN** `hc read` returns 5,000 lines
- **THEN** the result `data` contains only the last 200 lines

---
### Requirement: hc failures are reported, not fatal

Each `hc` invocation SHALL time out after 10 seconds. A timeout or non-zero exit SHALL produce `error: "hc_failed"` with stderr truncated to 500 characters, and the agent SHALL keep running.

#### Scenario: hc hangs

- **WHEN** `hc read` does not exit within 10 seconds
- **THEN** the agent kills it, replies with `error: "hc_failed"`, and continues processing later commands

---
### Requirement: Throttled status streaming of local terminals

The host agent SHALL report only local terminals, meaning `hc ls` entries whose `address` contains no `/`. It SHALL send a `snapshot` built from `hc ls --json` on every connect and every 60 seconds, filling `statusKind` and `statusMsg` from `hc get --json` for terminals whose status is `blocked`. It SHALL follow `hc events --json`, merge each `status` event into the last known terminal record (keeping `where` and `name`, taking `status`, `statusKind`, `statusMsg` from the event's status object), and SHALL send a `status` frame for a terminal only when its `status`, `statusMsg`, `where`, or `state` changed, at most once per terminal per second. If the `hc events` process exits, the agent SHALL restart it after 2 seconds and send a fresh snapshot.

#### Scenario: Remote terminals are not reported

- **WHEN** `hc ls --json` lists `t4x` and `macmini/t1`
- **THEN** the snapshot contains `t4x` and not `macmini/t1`

#### Scenario: Burst of output events

- **WHEN** `hc events` emits 50 lines for terminal `t4x` within one second and its status changes once
- **THEN** the agent sends at most one `status` frame for `t4x` in that second

##### Example: merging a status event

- **GIVEN** the last record for `t4x` is `{ "address": "t4x", "agent": "claude-code", "name": "csr-test", "status": "working" }`
- **WHEN** `hc events` emits `{ "params": { "type": "status", "terminal": "t4x", "data": { "status": { "app": "claude-code", "kind": "permission", "msg": "approve Bash: mkdir -p sub2", "state": "blocked" } } } }`
- **THEN** the agent sends a `status` frame whose terminal is `{ "address": "t4x", "agent": "claude-code", "name": "csr-test", "status": "blocked", "statusKind": "permission", "statusMsg": "approve Bash: mkdir -p sub2" }`

---
### Requirement: Create a Claude Code session beside an existing one

For `create`, after the target check, the host agent SHALL accept an optional `text` as the session name only if it is 1 to 64 characters with no control characters (tab and newline included), otherwise replying `error: "text_not_allowed"`. It SHALL count the live local terminals whose `agent` is `claude-code` in the same `hc ls --json` result and SHALL reply `error: "session_limit"` without running `hc run` when the count is at least `LIMITS.maxClaudeSessions` (40). Otherwise it SHALL run `hc get --json <target>`, take the working directory as `foreground.cwd` when the foreground `argv[0]` ends in `claude`, else the record's `cwd`, and SHALL run exactly `hc run --bg --json --no-parent --cwd <dir> [--label herdr.space=<id>] -- /bin/zsh -lc 'exec claude "$@"' csr [-n <name>]`, where `--label herdr.space=<id>` is present only when the target's labels include `herdr.space` (copying its value) and `[-n <name>]` only when a name was given. It SHALL reply `ok: true` with `data: { "address": <new address> }` taken from the `hc run` output, followed by a fresh `snapshot` frame, and `error: "hc_failed"` when `hc run` fails, times out or prints no address. The browser's frame SHALL NOT supply the directory, program, arguments or labels.

#### Scenario: Session created with a name

- **WHEN** the agent receives `{ "action": "create", "target": "t4w", "text": "fix login" }`, `t4w` is a live `claude-code` terminal whose `hc get` shows `foreground: { argv: ["claude"], cwd: "/Users/x/git/myAgent" }` and labels `{ "herdr.space": "spd42" }`, and `hc run` prints `{ "address": "t5a", "agent": "zsh", "state": "live" }`
- **THEN** it runs `hc run --bg --json --no-parent --cwd /Users/x/git/myAgent --label herdr.space=spd42 -- /bin/zsh -lc 'exec claude "$@"' csr -n "fix login"` and replies `ok: true` with `data: { "address": "t5a" }`

#### Scenario: Sibling outside Herdr desktop

- **WHEN** the target's `hc get` record has no `herdr.space` label and the agent receives a `create` without text
- **THEN** the `hc run` argv contains no `--label` and ends with `csr`

#### Scenario: Shell injection in the name stays one argument

- **WHEN** the agent receives `create` for `t4w` with text `x"; rm -rf ~; echo "`
- **THEN** the `hc run` argv ends with `csr`, `-n`, and that exact text as one element, and no other element contains it

#### Scenario: Cap reached

- **WHEN** `hc ls --json` lists 40 live local `claude-code` terminals and the agent receives a valid `create`
- **THEN** it replies `error: "session_limit"` and does not run `hc get` or `hc run`

##### Example: session name checks

| text | Result |
| ---- | ------ |
| (absent) | allowed, no `-n` |
| `fix login` | allowed |
| 64 × `a` | allowed |
| 65 × `a` | `text_not_allowed` |
| `a\tb` | `text_not_allowed` |
| `a\nb` | `text_not_allowed` |
| `""` (empty string) | `text_not_allowed` |

##### Example: working directory choice

| hc get foreground | hc get cwd | Directory used |
| ----------------- | ---------- | -------------- |
| `{ argv: ["claude"], cwd: "/a/myAgent" }` | `/a/newssite` | `/a/myAgent` |
| `{ argv: ["/Users/x/.local/bin/claude", "-n", "y"], cwd: "/a/b" }` | `/a/c` | `/a/b` |
| `{ argv: ["node"], cwd: "/a/b" }` | `/a/c` | `/a/c` |
| (absent) | `/a/c` | `/a/c` |


<!-- @trace
source: workspace-new-session
updated: 2026-12-03
code:
  - agent/src/allowlist.ts
  - README.md
  - worker/public/index.html
  - worker/package.json
  - agent/src/agent.ts
  - agent/src/hc.ts
  - worker/public/style.css
  - worker/src/dashboard/model.ts
  - worker/tsconfig.dashboard.json
  - worker/vitest.config.ts
  - shared/protocol.ts
  - worker/src/dashboard/main.ts
  - worker/tsconfig.json
tests:
  - agent/test/hc.test.ts
  - agent/test/allowlist.test.ts
  - agent/test/connection.test.ts
  - worker/test/create.test.ts
-->

---
### Requirement: Close a Claude Code session

For `close`, after the target check, the host agent SHALL run `hc kill --json <target>` and then `hc rm --json <target>`, and SHALL reply `ok: true` with `data: { "closed": <target> }` when both succeed, followed by a fresh `snapshot` frame built from `hc ls --json` so the closed terminal leaves the dashboard at once. When `hc kill` fails it SHALL NOT run `hc rm`; when either fails or times out it SHALL reply `error: "hc_failed"` with the detail.

#### Scenario: Session closed

- **WHEN** the agent receives `{ "action": "close", "target": "t55" }` and `t55` is a live `claude-code` terminal
- **THEN** it runs `hc kill --json t55` then `hc rm --json t55`, replies `ok: true` with `data: { "closed": "t55" }`, and then sends a `snapshot` that does not list `t55`

#### Scenario: Kill fails

- **WHEN** `hc kill --json t55` exits non-zero with stderr `no such terminal`
- **THEN** the agent replies `error: "hc_failed"` with detail `no such terminal` and does not run `hc rm`

<!-- @trace
source: workspace-new-session
updated: 2026-12-03
code:
  - agent/src/allowlist.ts
  - README.md
  - worker/public/index.html
  - worker/package.json
  - agent/src/agent.ts
  - agent/src/hc.ts
  - worker/public/style.css
  - worker/src/dashboard/model.ts
  - worker/tsconfig.dashboard.json
  - worker/vitest.config.ts
  - shared/protocol.ts
  - worker/src/dashboard/main.ts
  - worker/tsconfig.json
tests:
  - agent/test/hc.test.ts
  - agent/test/allowlist.test.ts
  - agent/test/connection.test.ts
  - worker/test/create.test.ts
-->

---
### Requirement: Screen watch streams the terminal

The host agent SHALL accept `watch` and `unwatch` commands carrying a `target` and the hub-supplied `origin`. `watch` SHALL be checked like `read` (live local `claude-code` terminal) and SHALL hold a lease for that `origin` and `target` for 30 seconds from the latest `watch`; `unwatch` SHALL end it. At most 4 leases SHALL exist at once; a `watch` that would create a fifth SHALL be answered with `error: "watch_limit"`.

When a lease starts, the agent SHALL read the terminal's `cols` and `rows` with `hc get` and SHALL open one `terminal.attach` stream for that lease through `hc connect` in framed mode, with `observe: false`, `history: 160`, and exactly those `cols` and `rows`, so that attaching does not change the terminal's size. It SHALL send the stream's output to the hub as `{ "type": "term", "origin", "target", "seq", "cols", "rows", "data" }`, where `data` is the output bytes encoded as base64, `cols` and `rows` are the terminal's current size, and `seq` starts at 1 per lease and increases by 1 per frame. The first frame of a lease SHALL carry `"reset": true` and SHALL begin with the stream's first paint. When `hc events` reports a `size` event for the lease's target, the agent SHALL take that event's `cols` and `rows` as the lease's size, and the next frame SHALL carry them; when no output follows within 50 milliseconds, the agent SHALL send a frame with empty `data` carrying the new size. The agent SHALL batch output so that it sends at most one `term` frame per lease every 50 milliseconds, and SHALL split output so that no frame's decoded `data` exceeds 32 KiB.

A lease SHALL end when it expires, on `unwatch`, when the hub connection closes, or when its stream closes or fails; the agent SHALL then close that stream and send no further frames for the lease. Renewing a lease SHALL keep its stream and its `seq`.

#### Scenario: First frame resets the screen

- **WHEN** origin `u1` watches `t4x`, whose size is 154 columns by 41 rows
- **THEN** the agent attaches with `cols: 154` and `rows: 41`, and its first frame is `{ "type": "term", "origin": "u1", "target": "t4x", "seq": 1, "reset": true, "cols": 154, "rows": 41, "data": <base64 of the first paint> }`

#### Scenario: Output is batched

- **WHEN** the stream delivers 30 chunks of output within 50 milliseconds after a frame was sent
- **THEN** the agent sends them as one frame whose `seq` is one more than the previous frame's

#### Scenario: Large output is split

- **WHEN** the stream delivers 80 KiB of output at once
- **THEN** the agent sends it as 3 frames with consecutive `seq`, none of whose decoded `data` exceeds 32 KiB

#### Scenario: Size change

- **WHEN** `hc events` reports `{ "type": "size", "terminal": "t4x", "data": { "cols": 120, "rows": 40 } }` while `t4x` is watched
- **THEN** the next frame for that lease carries `"cols": 120, "rows": 40`, and a frame with empty `data` is sent within 50 milliseconds if no output arrives

#### Scenario: Lease expires

- **WHEN** 30 seconds pass after the last `watch` for `u1` and `t4x` with no renewal
- **THEN** the agent closes that lease's stream and sends no further frames for it

#### Scenario: Watch limit

- **WHEN** 4 leases are active and a `watch` arrives for a fifth origin and target pair
- **THEN** the agent answers `{ "ok": false, "error": "watch_limit" }`


<!-- @trace
source: term-xterm-stream
updated: 2026-12-03
code:
  - agent/src/attach.ts
  - worker/public/style.css
  - agent/src/watch.ts
  - agent/src/hc.ts
  - worker/public/index.html
  - agent/src/allowlist.ts
  - agent/src/main.ts
  - agent/src/mouse.ts
  - worker/src/dashboard/css.d.ts
  - worker/src/dashboard/screen.ts
  - worker/src/dashboard/main.ts
  - agent/src/agent.ts
  - worker/src/dashboard/model.ts
  - README.md
  - shared/protocol.ts
  - worker/src/hub.ts
  - worker/package.json
tests:
  - agent/test/attach.test.ts
  - agent/test/connection.test.ts
  - agent/test/hc.test.ts
  - agent/test/mouse.test.ts
  - worker/test/hub.test.ts
  - agent/test/fixtures/hc-attach-framed.bin
  - agent/test/watch.test.ts
  - agent/test/allowlist.test.ts
  - worker/test/screen.test.ts
-->

---
### Requirement: Mouse input through the watch stream

The host agent SHALL accept a `mouse` command carrying a `target` and a `mouse` object `{ "kind", "button", "col", "row" }`, where `kind` is one of `press`, `release`, `wheel-up` and `wheel-down`, `button` is one of `left`, `middle` and `right` (ignored for wheel kinds), and `col` and `row` are integers counted from 1. It SHALL accept the command only when all of the following hold, otherwise replying `error: "mouse_not_allowed"` and writing nothing:

- the hub-supplied `origin` holds an active lease on `target`;
- the program in that terminal has enabled mouse reporting (DEC private mode 1000, 1002 or 1003 set and not reset in that lease's stream);
- `1 <= col <= cols` and `1 <= row <= rows` for the lease's current size;
- when SGR encoding (mode 1006) is not enabled, `col` and `row` are both at most 223.

The agent SHALL build the escape sequence itself and write it to the lease's attach stream as input: with mode 1006 enabled, `ESC [ < b ; col ; row M` for press and wheel and `ESC [ < b ; col ; row m` for release; otherwise `ESC [ M` followed by the bytes `32 + b`, `32 + col` and `32 + row`, with `b = 3` for release. `b` SHALL be 0 for left, 1 for middle, 2 for right, 64 for `wheel-up` and 65 for `wheel-down`. The agent SHALL NOT write any other input to an attach stream.

#### Scenario: SGR click

- **WHEN** origin `u1` watches `t4x`, the program has set modes 1000 and 1006, and `u1` sends `mouse` with `{ "kind": "press", "button": "left", "col": 10, "row": 5 }`
- **THEN** the agent writes `ESC [ < 0 ; 10 ; 5 M` to the stream and replies `ok: true`

##### Example: encodings

| Modes set | Event | Bytes written |
| --- | --- | --- |
| 1000, 1006 | release left at 10,5 | `ESC [ < 0 ; 10 ; 5 m` |
| 1000, 1006 | wheel-down at 3,7 | `ESC [ < 65 ; 3 ; 7 M` |
| 1000 | press right at 1,1 | `ESC [ M` then bytes 34, 33, 33 |
| 1000 | release left at 2,3 | `ESC [ M` then bytes 35, 34, 35 |

#### Scenario: Mouse reporting off

- **WHEN** the program in `t4x` has not set mode 1000, 1002 or 1003, or has reset it
- **THEN** a `mouse` command for `t4x` is answered with `error: "mouse_not_allowed"` and nothing is written

#### Scenario: No lease

- **WHEN** origin `u2` holds no lease on `t4x` and sends `mouse` for `t4x`
- **THEN** the agent replies `error: "mouse_not_allowed"` and writes nothing

#### Scenario: Position outside the screen

- **WHEN** the lease's size is 154 by 41 and a `mouse` command carries `col: 155`
- **THEN** the agent replies `error: "mouse_not_allowed"` and writes nothing

#### Scenario: Legacy encoding beyond its range

- **WHEN** the program set mode 1000 but not 1006, the size is 240 by 50, and a `mouse` command carries `col: 230`
- **THEN** the agent replies `error: "mouse_not_allowed"` and writes nothing

<!-- @trace
source: term-xterm-stream
updated: 2026-12-03
code:
  - agent/src/attach.ts
  - worker/public/style.css
  - agent/src/watch.ts
  - agent/src/hc.ts
  - worker/public/index.html
  - agent/src/allowlist.ts
  - agent/src/main.ts
  - agent/src/mouse.ts
  - worker/src/dashboard/css.d.ts
  - worker/src/dashboard/screen.ts
  - worker/src/dashboard/main.ts
  - agent/src/agent.ts
  - worker/src/dashboard/model.ts
  - README.md
  - shared/protocol.ts
  - worker/src/hub.ts
  - worker/package.json
tests:
  - agent/test/attach.test.ts
  - agent/test/connection.test.ts
  - agent/test/hc.test.ts
  - agent/test/mouse.test.ts
  - worker/test/hub.test.ts
  - agent/test/fixtures/hc-attach-framed.bin
  - agent/test/watch.test.ts
  - agent/test/allowlist.test.ts
  - worker/test/screen.test.ts
-->