## ADDED Requirements

### Requirement: Claude account folder per launcher

A launcher in the host config MAY carry `configDir`, a string of 1 to 1024 characters without NUL that is either an absolute path or starts with `~/` (where `~` is the agent's home). It SHALL be allowed only on a Claude launcher, and the path SHALL resolve to an existing directory when the agent starts; otherwise the agent SHALL stop at start with a message naming `launchers[<i>].configDir`, before it connects to the hub. `configDir` SHALL NOT be sent to the hub. Creating a session with a launcher that has `configDir` SHALL run `hc run` with the same arguments as for any Claude launcher except that the program after `--` SHALL be `/bin/zsh -lc 'export CLAUDE_CONFIG_DIR="$1"; shift; exec claude "$@"' csr <resolved configDir>` followed by the launcher's extra arguments, `-n <name>` and the prompt as before; a launcher without `configDir` SHALL use the existing argv unchanged. For the recap, session report and session-file lookups of "Claude Code recap in snapshots" and "Session report in snapshots", the agent SHALL consider the config folders `<home>/.claude` and then each distinct resolved `configDir` in launcher order: for a pid it SHALL use the first folder containing `sessions/<pid>.json` and look for the transcript only under that folder's `projects`, with the same path checks as for `<home>/.claude`; a Claude Code process SHALL count as having a session when any of those folders contains `sessions/<pid>.json`.

#### Scenario: Session started under another account

- **WHEN** `agent.json` lists `{ "id": "claude-work", "label": "Claude Code（公司）", "argv": ["claude"], "configDir": "~/.claude-work" }`, the home is `/Users/x`, `/Users/x/.claude-work` is a directory, and the page sends `create` with `launcher: "claude-work"`, `target` `t4w` and `text` `修 bug`
- **THEN** the agent runs `hc run` with, after `--`, `/bin/zsh -lc 'export CLAUDE_CONFIG_DIR="$1"; shift; exec claude "$@"' csr /Users/x/.claude-work -n 修 bug`

#### Scenario: Recap from the other folder

- **WHEN** a Claude Code terminal's `foreground.pid` is `512`, `/Users/x/.claude/sessions/512.json` does not exist, and `/Users/x/.claude-work/sessions/512.json` names a session whose transcript is under `/Users/x/.claude-work/projects/-Users-x-git-a/`
- **THEN** the snapshot carries that transcript's recap and report, and no folder under `/Users/x/.claude/projects` is searched for it

#### Scenario: Missing folder stops the agent

- **WHEN** `agent.json` lists a Claude launcher with `configDir` `~/.claude-nope` and that path does not exist
- **THEN** the agent exits at start with a message naming `launchers[0].configDir` and does not connect

##### Example: configDir checks

| launcher | configDir | Result |
| -------- | --------- | ------ |
| `claude` argv `["claude"]` | (absent) | today's argv |
| `claude` argv `["claude"]` | `~/.claude-work` (exists) | resolved `/Users/x/.claude-work` |
| `claude` argv `["/opt/bin/claude", "--model", "opus"]` | `/Users/x/acct2` (exists) | resolved `/Users/x/acct2` |
| `claude` argv `["claude"]` | `.claude-work` | exit: not absolute or `~/` |
| `claude` argv `["claude"]` | `~/.claude-nope` (missing) | exit: not a directory |
| `codex` argv `["codex"]` | `~/.claude-work` | exit: only on Claude launchers |
| `claude` argv `["claude"]` | `""` | exit |

### Requirement: Report skill notice for account folders

For each Claude launcher, the host agent SHALL check whether `<folder>/skills/csr-report/SKILL.md` exists, following symbolic links, where `<folder>` is the launcher's resolved `configDir`, or `<home>/.claude` when it has none. At start it SHALL log one line for each launcher whose folder lacks it, naming the launcher id, the folder, and the command `mkdir -p <folder>/skills && ln -s <repo>/skills/csr-report <folder>/skills/csr-report`, where `<repo>` is the repository checkout the agent runs from; the agent SHALL still start. Each snapshot SHALL re-check and set `reportSkill: false` on the `launchers` entry of every Claude launcher whose folder lacks it, and SHALL leave `reportSkill` out otherwise; no path SHALL be sent.

#### Scenario: Account folder without the skill

- **WHEN** the launcher `claude-work` has `configDir` `/Users/x/.claude-work` and `/Users/x/.claude-work/skills/csr-report/SKILL.md` does not exist
- **THEN** the start log names `claude-work`, `/Users/x/.claude-work` and the `ln -s` command, and the snapshot lists `{ "id": "claude-work", "label": "Claude Code（公司）", "reportSkill": false }`

#### Scenario: Skill installed while running

- **WHEN** the owner then links the skill into `/Users/x/.claude-work/skills/csr-report`
- **THEN** the next snapshot lists `claude-work` without `reportSkill`
