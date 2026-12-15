## ADDED Requirements

### Requirement: Create form warns about a missing report skill

While the create form's agent select is shown and the chosen launcher's entry has `reportSkill: false`, the form SHALL show, below the select, `這個帳號沒有安裝 csr-report skill，它的 session 不會產生回報；安裝指令見這台主機的 agent log。`; otherwise that notice SHALL be hidden. Changing the selected launcher or the host SHALL update it.

#### Scenario: Notice for an account without the skill

- **WHEN** the create form for `macbook` offers `Claude Code` and `Claude Code（公司）`, and the snapshot lists `claude-work` with `reportSkill: false`
- **THEN** choosing `Claude Code（公司）` shows the notice, and choosing `Claude Code` hides it
