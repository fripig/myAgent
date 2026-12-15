## ADDED Requirements

### Requirement: Create form warns about a missing report skill

While the create form has a host, and the launcher it will use has `reportSkill: false` — the chosen one when the agent select is shown, otherwise the host's `defaultLauncher` (or its first launcher when that is not listed) — the form SHALL show, below the agent select's place, `這個帳號沒有安裝 csr-report skill，它的 session 不會產生回報；安裝指令見這台主機的 agent log。`; otherwise that notice SHALL be hidden. Changing the selected launcher or the host, or a new snapshot of that host, SHALL update it.

#### Scenario: Notice for an account without the skill

- **WHEN** the create form for `macbook` offers `Claude Code` and `Claude Code（公司）`, and the snapshot lists `claude-work` with `reportSkill: false`
- **THEN** choosing `Claude Code（公司）` shows the notice, and choosing `Claude Code` hides it

#### Scenario: Host with a single launcher

- **WHEN** the create form is for `macmini`, whose snapshot lists only `{ "id": "claude", "label": "Claude Code", "reportSkill": false }`, so no agent select is shown
- **THEN** the form still shows the notice
