## MODIFIED Requirements

### Requirement: List assigned issues for a session's repository

For `issues`, after the target check, the host agent SHALL take the directory as in `create` (from `hc get --json <target>`) and SHALL run, each as `/bin/zsh -lc 'exec "$@"' csr <program> <args…>` with the given cwd, at most `LIMITS.toolTimeoutMs` (12000 ms) each, stdout capped at `LIMITS.toolMaxBytes` (1048576 bytes), and without `HC_*` environment variables:

1. `git rev-parse --show-toplevel` in the directory → root;
2. `git remote get-url origin` in root → provider: GitHub when the URL matches `github.com` followed by `:` or `/` (case-insensitive), otherwise or on failure GitLab;
3. GitHub: `gh issue list --assignee @me --state open --limit 100 --json number,title,labels,url,updatedAt` in root; GitLab: `glab issue list --assignee=@me --per-page 100 --output json` in root. When the frame's `scope` is `"all"`, the same commands SHALL run without the assignee arguments (`--assignee @me` for GitHub, `--assignee=@me` for GitLab); any other or missing `scope` SHALL list assigned issues. No part of the frame SHALL become an argument.

It SHALL reply `ok: true` with `data: { "root", "provider": "github" | "gitlab", "scope": "mine" | "all", "board", "issues" }`, where `scope` is `"all"` exactly when the unfiltered commands ran, `board` comes from "Issue board from the repository's CLAUDE.md" and each of at most 100 issues is `{ "id", "title", "url", "updatedAt", "status", "labels" }`: `id` from `number` (GitHub) or `iid` (GitLab), `url` from `url` or `web_url` kept only when it starts with `https://` (else `""`), `title` with control characters removed, `status` the first of the issue's labels that is a board status, else `（無狀態）`, and `labels` the issue's label names in the CLI's order with control characters removed, empty names dropped, each cut to 50 characters, at most 20. It SHALL reply `error: "issues_failed"` with a detail of at most 500 characters when the directory is missing (`no working directory for target`), step 1 fails (`not a git repository`), or step 3 exits non-zero, times out, exceeds the cap, or prints output that is not a JSON array.

#### Scenario: GitHub issues listed

- **WHEN** the agent receives `{ "action": "issues", "target": "t4w" }`, the directory is `/Users/x/git/myAgent/.claude/worktrees/a`, `git rev-parse --show-toplevel` prints `/Users/x/git/myAgent/.claude/worktrees/a`, origin is `https://github.com/fripig/myAgent.git`, and `gh issue list` prints `[{"number":12,"title":"新增登入頁","labels":[{"name":"bug"},{"name":"進行中"}],"url":"https://github.com/fripig/myAgent/issues/12","updatedAt":"2026-12-01T00:00:00Z"}]`
- **THEN** it replies `ok: true` with `provider: "github"`, `scope: "mine"`, `root: "/Users/x/git/myAgent/.claude/worktrees/a"` and `issues: [{ "id": 12, "title": "新增登入頁", "url": "https://github.com/fripig/myAgent/issues/12", "updatedAt": "2026-12-01T00:00:00Z", "status": "進行中", "labels": ["bug", "進行中"] }]`

#### Scenario: All open issues listed

- **WHEN** the agent receives `{ "action": "issues", "target": "t4w", "scope": "all" }` for a GitHub repository
- **THEN** it ran `gh issue list --state open --limit 100 --json number,title,labels,url,updatedAt` and replies with `scope: "all"`

#### Scenario: Unknown scope lists assigned issues

- **WHEN** the agent receives `issues` with `"scope": "everyone"`
- **THEN** it ran the command with the assignee arguments and replies with `scope: "mine"`

#### Scenario: GitLab issues listed

- **WHEN** origin is `git@gitlab.example.com:team/site.git` and `glab issue list` prints `[{"iid":303,"title":"匯出 CSV","labels":[],"web_url":"https://gitlab.example.com/team/site/-/issues/303","updated_at":"2026-11-30T00:00:00Z"}]`
- **THEN** it ran `glab issue list --assignee=@me --per-page 100 --output json` and replies `provider: "gitlab"` with one issue `{ "id": 303, "status": "（無狀態）", "labels": [], "url": "https://gitlab.example.com/team/site/-/issues/303" }`

#### Scenario: Not a repository

- **WHEN** `git rev-parse --show-toplevel` exits 128
- **THEN** the agent replies `error: "issues_failed"` with detail `not a git repository` and runs no `gh` or `glab`

#### Scenario: CLI not logged in

- **WHEN** `gh issue list` exits 4 with stderr `To get started with GitHub CLI, please run:  gh auth login`
- **THEN** the agent replies `error: "issues_failed"` with that first stderr line as detail

#### Scenario: CLI hangs

- **WHEN** `glab issue list` does not exit within 12000 ms
- **THEN** the agent kills it and replies `error: "issues_failed"`

##### Example: issue field mapping

| Raw | Mapped |
| --- | ------ |
| `url: "javascript:alert(1)"` | `url: ""` |
| `title: "a\u001b[31mb"` | `title: "a[31mb"` |
| labels `["討論中", "進行中"]` with board `進行中, 討論中, 已完成` | `status: "討論中"`, `labels: ["討論中", "進行中"]` |
| labels `["", "a\u0007b", 60 × "x"]` | `labels: ["ab", 50 × "x"]` |
| 25 labels | first 20 kept |
| 150 issues | first 100 kept |
