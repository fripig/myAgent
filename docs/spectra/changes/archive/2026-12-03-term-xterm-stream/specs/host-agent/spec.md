## MODIFIED Requirements

### Requirement: Action allowlist

The host agent SHALL execute only the actions `list`, `read`, `send`, `key`, `interrupt`, `watch`, `unwatch`, `mouse`, `create`, and `close`, and SHALL answer any other action with `error: "action_not_allowed"`. It SHALL invoke no `hc` subcommand other than `ls`, `events`, `get`, `read`, `send`, `keys`, `interrupt`, `run`, `kill`, `rm`, and `connect`, passing arguments as an argv array, SHALL never pass `--force` to `hc send`, and SHALL invoke `hc run` only with the fixed argv defined in "Create a Claude Code session beside an existing one". Over an `hc connect` connection it SHALL call only the methods `hello` and `terminal.attach`.

#### Scenario: Disallowed action

- **WHEN** the agent receives `{ "type": "cmd", "id": "x", "action": "exec", "text": "ls" }`
- **THEN** it replies `{ "type": "result", "id": "x", "ok": false, "error": "action_not_allowed" }` and runs no `hc` command

#### Scenario: Connect is used only to attach

- **WHEN** the agent opens a watch stream for `t4x`
- **THEN** the only JSON-RPC methods it sends on that `hc connect` connection are `hello` and `terminal.attach`

## REMOVED Requirements

### Requirement: Screen watch streams changed lines

**Reason**: `hc read` strips every escape sequence, so the line diff cannot carry colours, attributes, cursor position or mouse modes. The raw `terminal.attach` stream replaces it.
**Migration**: Use "Screen watch streams the terminal": the agent sends `term` frames with raw terminal bytes instead of `screen` frames with changed lines. Agent, hub and dashboard are deployed together.

## ADDED Requirements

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
