## MODIFIED Requirements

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
