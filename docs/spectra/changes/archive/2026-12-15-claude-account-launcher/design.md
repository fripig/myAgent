## Context

`agent/src/launchers.ts` `parseLaunchers` validates `launchers` from `agent.json`; a launcher whose `argv[0]` is `claude` (a Claude launcher) is started by `hc.create` in `agent/src/hc.ts` as `hc run … -- /bin/zsh -lc 'exec claude "$@"' csr <extra args> [-n name] [prompt]` (`CREATE_ARGV`). `agent/src/recap.ts` `createRecapReader(home)` reads `<home>/.claude/sessions/<pid>.json` and transcripts under `<home>/.claude/projects` for recaps, reports and `hasSession`. Claude Code takes its config folder from the `CLAUDE_CONFIG_DIR` environment variable, default `~/.claude`.

## Goals / Non-Goals

**Goals:**

- Start a Claude session under another account's config folder, chosen through the launcher select.
- Recaps and reports keep working for sessions of every configured account.

**Non-Goals:**

- Account handling (login, tokens), a separate account select, the skill list, showing a session's account.

## Decisions

### `configDir` on a Claude launcher

A launcher may carry `configDir`: a string of at most 1024 characters without NUL, either absolute or starting with `~/` (expanded to the agent's home). It SHALL resolve to an existing directory when the agent starts, and is allowed only on Claude launchers. Any violation stops the agent at start naming `launchers[i].configDir`, like the other launcher checks. The resolved path never leaves the host; the page still sees only `id` and `label`. Alternative considered: free-form `env` per launcher — rejected, it would let a config edit change any variable (PATH, NODE_OPTIONS) of a session, while only one variable is needed.

### Fixed script with the folder as an argument

With `configDir` the create argv becomes `/bin/zsh -lc 'export CLAUDE_CONFIG_DIR="$1"; shift; exec claude "$@"' csr <configDir> <extra args> [-n name] [prompt]`. The folder is passed as a positional argument, never put into the script text, so no path character is interpreted by the shell. `export` runs after the login profile, so a `CLAUDE_CONFIG_DIR` set in the owner's shell profile does not win. Launchers without `configDir` keep today's argv exactly.

### Lookups search every configured folder

`createRecapReader(home, fs, extraDirs)` keeps an ordered list of config folders: `<home>/.claude` first, then each distinct resolved `configDir` in launcher order. For a pid it uses the first folder whose `sessions/<pid>.json` exists, and searches transcripts only under that same folder's `projects`. `hasSession(pid)` is true when any folder has `sessions/<pid>.json`. The existing path checks (session id pattern, single directory under `projects`) apply per folder. Alternative considered: remember which launcher created each terminal — rejected, sessions started outside the dashboard (or before an agent restart) would lose their recap.

### Report skill check

Sessions write reports only when Claude Code finds the `csr-report` skill in its config folder (`<folder>/skills/csr-report/SKILL.md`, a symlink allowed). The agent checks each Claude launcher's folder (`configDir`, or `<home>/.claude` without one): at start it logs one line per launcher missing it, naming the folder and the command `mkdir -p <folder>/skills && ln -s <repo>/skills/csr-report <folder>/skills/csr-report`, where `<repo>` is the checkout the agent runs from. Each snapshot re-checks (one `stat` per Claude launcher) and sets `reportSkill: false` on that launcher's `LauncherInfo`, so installing clears the notice without a restart. Only a boolean leaves the host, never a path. The create form shows `這個帳號沒有安裝 csr-report skill，它的 session 不會產生回報；安裝指令見這台主機的 agent log。` under the agent select while such a launcher is chosen. Alternative considered: install the skill automatically — rejected, the owner chose a notice and the agent should not write into account folders.

### Assumption to confirm

That Claude Code with `CLAUDE_CONFIG_DIR` writes `sessions/<pid>.json` and `projects/` inside that folder is inferred from its use of the variable for all of `~/.claude`, not yet observed on these hosts. Task 2.1 checks it on a real logged-in folder before the change is considered done.

## Risks / Trade-offs

- [A second folder lacks the owner's hooks and settings] → setup step in the proposal: copy what is wanted from `~/.claude/settings.json`.
- [A wrong `configDir` stops the agent at start] → same behaviour as other launcher errors; the log names the field.

## Implementation Contract

- `parseLaunchers(cfg, home)` returns launchers with an optional resolved `configDir`; `Launcher` gains `configDir?: string`.
- `hc.create` builds the argv above only when `launcher.configDir` is set.
- `createRecapReader(home, fs = nodeRecapFs, extraDirs = [])` (`fs` was already the second parameter); `main.ts` passes the resolved `configDir`s.
