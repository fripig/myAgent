## MODIFIED Requirements

### Requirement: Command routing and results

The hub SHALL forward each browser `cmd` frame only to the agent socket of the frame's `host`, adding an `origin` field identifying the sending browser socket, passing on the frame's `target`, `text`, `key` and `mouse` fields unchanged, passing on `issue` only when it is a number, and passing on `launcher` only when it is a string, and SHALL deliver each agent `result` frame and each agent `term` frame only to the browser socket whose identifier equals the frame's `origin`, removing `origin` and adding the agent's `host` to `term` frames. Term frames SHALL NOT be stored.

#### Scenario: Command reaches only its host

- **WHEN** agents for `macbook` and `macmini` are connected and a browser sends `{ "type": "cmd", "id": "r1", "host": "macmini", "action": "list" }`
- **THEN** only the `macmini` agent receives the command

#### Scenario: Two browsers, one result

- **WHEN** browser A sends a command and the agent replies with a `result` carrying A's origin
- **THEN** browser A receives the result and browser B does not

#### Scenario: Mouse field is forwarded

- **WHEN** a browser sends `{ "type": "cmd", "id": "m1", "host": "macbook", "action": "mouse", "target": "t4x", "mouse": { "kind": "press", "button": "left", "col": 10, "row": 5 } }`
- **THEN** the `macbook` agent receives the same frame with the same `mouse` object and an added `origin`

#### Scenario: Term frame reaches only its watcher

- **WHEN** browsers A and B are connected and the `macbook` agent sends `{ "type": "term", "origin": <A's id>, "target": "t4x", "seq": 1, "reset": true, "cols": 80, "rows": 24, "data": "G1sxbQ==" }`
- **THEN** browser A receives `{ "type": "term", "host": "macbook", "target": "t4x", "seq": 1, "reset": true, "cols": 80, "rows": 24, "data": "G1sxbQ==" }` and browser B receives nothing

#### Scenario: Issue number forwarded

- **WHEN** a browser sends `{ "type": "cmd", "id": "r2", "host": "macbook", "action": "create", "target": "t4w", "text": "#12 x", "issue": 12 }`
- **THEN** the `macbook` agent receives a frame with `"issue": 12`

#### Scenario: Launcher id forwarded

- **WHEN** a browser sends `{ "type": "cmd", "id": "r3", "host": "macbook", "action": "create", "target": "t4w", "launcher": "codex" }`
- **THEN** the `macbook` agent receives a frame with `"launcher": "codex"`

#### Scenario: Non-string launcher dropped

- **WHEN** a browser sends a `create` with `"launcher": ["codex", "--yolo"]`
- **THEN** the agent receives the frame without a `launcher` field

#### Scenario: Non-numeric issue dropped

- **WHEN** a browser sends a `create` with `"issue": "12; rm -rf ~"`
- **THEN** the agent receives the frame without an `issue` field


### Requirement: Status fan-out and last snapshot per host

The hub SHALL broadcast every agent `snapshot` and `status` frame to all browser sockets with `host` set to the sending socket's host id, overwriting any `host` value the agent supplied, SHALL keep a snapshot's `launchers` when it is an array and its `defaultLauncher` when it is a string, in both the broadcast and the stored copy, SHALL persist the most recent `snapshot` of each host in Durable Object storage, and SHALL send every stored snapshot to each newly connected browser socket.

#### Scenario: Agent cannot spoof another host

- **WHEN** the `macbook` agent sends `{ "type": "snapshot", "host": "macmini", "terminals": [] }`
- **THEN** browsers receive the snapshot with `host` equal to `macbook`

#### Scenario: Page opened after snapshots

- **WHEN** both hosts have sent snapshots and a browser connects afterwards
- **THEN** the browser receives both stored snapshots before any new agent frame arrives

#### Scenario: Launch options replayed

- **WHEN** the `macbook` agent sent a snapshot with `launchers: [{ "id": "claude", "label": "Claude Code" }, { "id": "codex", "label": "Codex" }]` and `defaultLauncher: "codex"`, and a browser connects afterwards
- **THEN** the stored snapshot it receives for `macbook` carries the same `launchers` and `defaultLauncher`

##### Example: stored snapshot replay

- **GIVEN** the `macmini` agent sent `{ "type": "snapshot", "terminals": [{ "address": "t1", "agent": "claude-code", "status": "done" }], "at": 1000 }`
- **WHEN** a browser connects at time 2000
- **THEN** the browser's first snapshot frame is `{ "type": "snapshot", "host": "macmini", "terminals": [{ "address": "t1", "agent": "claude-code", "status": "done" }], "at": 1000 }`

