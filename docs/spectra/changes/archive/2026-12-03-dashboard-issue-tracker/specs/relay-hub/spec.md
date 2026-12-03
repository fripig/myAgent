## MODIFIED Requirements

### Requirement: Command routing and results

The hub SHALL forward each browser `cmd` frame only to the agent socket of the frame's `host`, adding an `origin` field identifying the sending browser socket, passing on the frame's `target`, `text`, `key` and `mouse` fields unchanged, and passing on `issue` only when it is a number, and SHALL deliver each agent `result` frame and each agent `term` frame only to the browser socket whose identifier equals the frame's `origin`, removing `origin` and adding the agent's `host` to `term` frames. Term frames SHALL NOT be stored.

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

#### Scenario: Non-numeric issue dropped

- **WHEN** a browser sends a `create` with `"issue": "12; rm -rf ~"`
- **THEN** the agent receives the frame without an `issue` field
