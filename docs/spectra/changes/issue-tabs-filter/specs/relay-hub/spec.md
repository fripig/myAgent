## ADDED Requirements

### Requirement: Forward the issue scope

For a browser `cmd` frame, the hub SHALL pass on `scope` to the agent only when it is the string `"all"`, and SHALL drop any other `scope` value.

#### Scenario: All scope forwarded

- **WHEN** a browser sends `{ "type": "cmd", "id": "r5", "host": "macbook", "action": "issues", "target": "t4w", "scope": "all" }`
- **THEN** the `macbook` agent receives a frame with `"scope": "all"`

#### Scenario: Other scope dropped

- **WHEN** a browser sends an `issues` frame with `"scope": "--author=x"`
- **THEN** the agent receives the frame without a `scope` field
