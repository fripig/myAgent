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

The host agent SHALL execute only the actions `list`, `read`, `send`, `key`, `interrupt`, `watch`, and `unwatch`, and SHALL answer any other action with `error: "action_not_allowed"`. It SHALL invoke no `hc` subcommand other than `ls`, `events`, `get`, `read`, `send`, `keys`, and `interrupt`, passing arguments as an argv array, and SHALL never pass `--force` to `hc send`.

#### Scenario: Disallowed action

- **WHEN** the agent receives `{ "type": "cmd", "id": "x", "action": "exec", "text": "ls" }`
- **THEN** it replies `{ "type": "result", "id": "x", "ok": false, "error": "action_not_allowed" }` and runs no `hc` command

---
### Requirement: Target restricted to live local Claude Code terminals

Before every `read`, `send`, `key`, or `interrupt`, the host agent SHALL run `hc ls --json` and SHALL proceed only if `target` matches `^t[0-9a-z]+$` and names a terminal with `agent` equal to `claude-code` and `state` equal to `live`; otherwise it SHALL reply with `error: "target_not_allowed"`.

#### Scenario: Shell terminal refused

- **WHEN** the agent receives a `send` for target `t2` and `hc ls --json` lists `t2` with `agent` `zsh`
- **THEN** it replies with `error: "target_not_allowed"` and does not run `hc send`

##### Example: target checks

| target | hc ls entry | Result |
| ------ | ----------- | ------ |
| `t4x` | agent `claude-code`, state `live` | allowed |
| `t2` | agent `zsh`, state `live` | `target_not_allowed` |
| `macmini/t1` | agent `claude-code`, state `live` (seen over the machine link) | `target_not_allowed` |
| `t9z` | not listed | `target_not_allowed` |
| `t4w; rm -rf ~` | (pattern fails) | `target_not_allowed` |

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
### Requirement: Screen watch streams changed lines

The host agent SHALL accept `watch` and `unwatch` commands carrying a `target` and the hub-supplied `origin`. `watch` SHALL be checked like `read` (live local `claude-code` terminal) and SHALL hold a lease for that `origin` and `target` for 30 seconds from the latest `watch`; `unwatch` SHALL end it. At most 4 leases SHALL exist at once; a `watch` that would create a fifth SHALL be answered with `error: "watch_limit"`. Every 500 milliseconds the agent SHALL read the visible screen (`hc read <target>`, no history) of each leased target, split it into lines, and, only when the lines differ from the last frame sent for that lease, send `{ "type": "screen", "origin", "target", "seq" }` with either `full` (all lines, used for a lease's first frame) or `changes` (an array of `[index, text]` for lines whose text changed) plus `length` (the new line count). `seq` SHALL start at 1 per lease and increase by 1 per frame. A lease SHALL end when it expires or when reading its target fails, after which no frames are sent for it.

#### Scenario: First frame is full

- **WHEN** origin `u1` watches `t4x` whose screen is `a`, `b`, `c`
- **THEN** within one poll interval the agent sends `{ "type": "screen", "origin": "u1", "target": "t4x", "seq": 1, "full": ["a", "b", "c"] }`

#### Scenario: Only changed lines are sent

- **WHEN** after that frame the screen becomes `a`, `B`, `c`
- **THEN** the next frame is `{ "type": "screen", "origin": "u1", "target": "t4x", "seq": 2, "changes": [[1, "B"]], "length": 3 }`

#### Scenario: Unchanged screen sends nothing

- **WHEN** the screen stays `a`, `B`, `c` for several poll intervals
- **THEN** no screen frame is sent for that lease

#### Scenario: Lease expires

- **WHEN** 30 seconds pass after the last `watch` for `u1` and `t4x` with no renewal
- **THEN** the agent stops reading `t4x` for that lease and sends no further frames for it

#### Scenario: Watch limit

- **WHEN** 4 leases are active and a `watch` arrives for a fifth origin and target pair
- **THEN** the agent answers `{ "ok": false, "error": "watch_limit" }`