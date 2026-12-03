## Context

The dashboard (worker/src/dashboard/, worker/public/) lists Herdr Claude Code sessions from all hosts and lets the owner read, type into, create and close them. Every host action goes browser → hub (`worker/src/hub.ts`, which forwards `target`, `text`, `key`) → host agent, where `handleCmd` in `agent/src/allowlist.ts` is the single enforcement point: fixed action list, target re-resolved with `hc ls --json`, only live local `claude-code` terminals, argv-only process calls.

The `gl-issues` mod (`~/.claude/plugins/marketplaces/claude-mod-gl-issues/hooks/register.tsx`) already defines the behaviour the owner wants: provider from the `origin` remote (`gh` for github.com, `glab` otherwise), `--assignee @me` open issues, board statuses from a `## Issue 狀態` list in the project's `CLAUDE.md` (default list otherwise, last entry = done), issue-number extraction from session titles and cwd, and a ▶ that starts `claude -n "#<id> <title>"` with a fixed "read the issue, summarise, stop" first prompt. This change ports that behaviour to the dashboard, without the mod's 其他／已關閉 tabs.

Constraint: the agent runs under launchd without the owner's PATH; `create` already solves this with a login shell (`/bin/zsh -lc 'exec claude "$@"' csr …`).

## Goals / Non-Goals

**Goals:**

- From any session's panel, show the owner's open assigned issues of that session's repository, grouped by board status.
- Show which sessions on the same host and repository mention each issue, and select one with a tap.
- Start a session for an issue whose first prompt is fixed by the agent.
- Keep the agent the only enforcement point; the browser supplies only a target, a session name and an issue number.

**Non-Goals:**

- 「其他」(others' issues) and 「已關閉」 tabs from the mod.
- Writing to issues (labels, comments, close) or to `CLAUDE.md` (no `/gl-issues-init` equivalent).
- Automatic periodic refresh; the view loads on open and on 重新整理.
- Matching sessions by transcript content (the mod greps user prompts in `~/.claude/projects/*.jsonl`); only name, where and cwd are used.
- Remembering collapsed groups across reloads.
- A dashboard-wide issue overview across all projects.

## Decisions

### Issue view opened per session, not per project list

The panel's Issues button sends `issues` for the selected session. The agent resolves the repository root, so the dashboard never guesses roots from cwds and one host round-trip serves one view. Alternative considered: a global list keyed by deduplicated cwds — rejected because the dashboard cannot know repository roots and would issue one call per cwd (22 Claude Code sessions measured on the MacBook, 2026-12-03).

### Tool calls through a fixed login-shell argv

The agent runs `git`, `gh` and `glab` as `/bin/zsh -lc 'exec "$@"' csr <program> <args…>` with the process cwd set by the agent, the program chosen by agent code from exactly `git`, `gh`, `glab`, every argument a separate argv element. A login shell gives the owner's PATH and CLI auth config, the same reason `create` uses one. Alternative: configurable absolute paths in agent.json — rejected as extra setup on both hosts for no security gain (the shell script is constant).

Fixed argv per step:

| Step | argv after `csr` | cwd |
| ---- | ---------------- | --- |
| root | `git rev-parse --show-toplevel` | session directory |
| remote | `git remote get-url origin` | root |
| GitHub list | `gh issue list --assignee @me --state open --limit 100 --json number,title,labels,url,updatedAt` | root |
| GitLab list | `glab issue list --assignee=@me --per-page 100 --output json` | root |

Each call: `LIMITS.toolTimeoutMs` (12 000 ms) timeout with SIGKILL, stdout capped at `LIMITS.toolMaxBytes` (1 MiB), environment without `HC_*` (reuse `hcEnv`).

### Board read from the repository root by the agent

The agent reads `<root>/CLAUDE.md`, then `<root>/.claude/CLAUDE.md`, parses the first `## Issue 狀態` list (the mod's `parseBoard` rules: heading `#{1,6} issue 狀態` case-insensitive, list items `-`/`*`/`+`, optional trailing `#rgb`/`#rrggbb` colour, stop at the next heading) and returns only the parsed board, never file text. Missing file or no list → default board `進行中, 檢驗中, 測試站待檢驗, 正式站待檢驗, 已上線待檢驗, 可處理, 討論中, 已完成`. The last status is the done status. Non-done statuses without an explicit colour take the mod's palette `#4ade80, #facc15, #22d3ee, #c084fc, #60a5fa, #fb923c, #f472b6` in order, cycling.

### Status assigned by the agent

Each issue's `status` is its first label that is a board status, else `（無狀態）`. The agent returns `{ id, title, url, updatedAt, status }`; labels are not sent. This keeps the dashboard to grouping and display.

### First prompt as a positional claude argument

`create` with `issue` appends the prompt as the last argv element (`claude -n <name> <prompt>` starts an interactive session with that first message). Alternative: wait for the new session to become idle, then `hc send` — rejected: needs polling and races with startup, while the positional argument is already one argv element passed through `"$@"`. The prompt is built by the agent:

- GitHub: ``請先用 `gh issue view <id> --json title,body,labels,comments` 讀取 issue #<id> 的內容與留言，摘要需求、驗收條件與待釐清的地方。摘要完先停下來等我指示，不要開始改程式碼。``
- GitLab: the same text with `glab issue view <id> --comments`.

The provider is detected from the target's directory (`git remote get-url origin`, cwd = that directory); on failure it falls back to GitLab, as the mod does.

### Session matching in the dashboard

The dashboard takes rows on the view's host whose `cwd` equals the root or starts with `<root>/`, and extracts issue numbers from `name`, `where` and `cwd` with the mod's pattern: `/issues/<n>`, `/work_items/<n>`, `gl-<n>`, `#<n>`, `issue <n>`, `issue #<n>`, `work item <n>`, `票 <n>` (keywords case-insensitive, 1–5 digits, word boundary after). Worktrees under `<root>/.claude/worktrees/…` therefore match their parent repository.

### New error code and longer browser timeout

Tool failures reply `issues_failed` with the first stderr line (≤ 500 characters) so they are distinguishable from `hc_failed`. One `issues` call may run three sequential tools, so the dashboard waits `LIMITS.issuesResultTimeoutMs` (40 000 ms) for it instead of `resultTimeoutMs` (15 000 ms). This is an estimate: 3 × 12 s worst case plus the `hc` calls; a normal `gh issue list` is assumed to take 1–2 s, unmeasured — the manual end-to-end task records the real duration, and if it stays under 5 s the timeout stays as is.

## Implementation Contract

**Protocol (shared/protocol.ts)**

- `ACTIONS` adds `"issues"`.
- `CmdFrame` gains `issue?: number`.
- `ErrorCode` adds `"issues_failed"`.
- `LIMITS` adds `toolTimeoutMs: 12_000`, `toolMaxBytes: 1_048_576`, `maxIssues: 100`, `issuesResultTimeoutMs: 40_000`, `maxIssueId: 999_999`.
- Types `IssueBoard { statuses: string[]; colors: Record<string, string>; done: string }`, `IssueItem { id: number; title: string; url: string; updatedAt: string; status: string }`, `IssuesData { root: string; provider: "github" | "gitlab"; board: IssueBoard; issues: IssueItem[] }`.

**Agent `issues`**

- Same target check as other actions (live local `claude-code`, else `target_not_allowed`).
- Directory = `siblingDir(hc get --json <target>)`; none → `issues_failed` with detail `no working directory for target`.
- Runs root → remote → list as in the table. `git rev-parse` failure → `issues_failed` with detail `not a git repository`. List exit ≠ 0, timeout, output over cap or JSON parse failure → `issues_failed` with detail.
- Remote URL matching `/github\.com[:/]/i` → GitHub; anything else, or remote lookup failure → GitLab.
- Replies `ok: true` with `data: IssuesData`: at most 100 issues, control characters removed from titles, `url` kept only when it starts with `https://` (otherwise `""`).

**Agent `create` with `issue`**

- `issue` absent → unchanged behaviour.
- `issue` present but not an integer in 1…999 999 → `text_not_allowed`, no `hc get`, no `hc run`.
- Otherwise the `hc run` argv is the existing one with the prompt appended as one element after `-n <name>` (after `csr` when no name).

**Hub**

- Forwards `issue` only when it is a number; drops it otherwise.

**Dashboard**

- Panel button `Issues` (disabled while the host is offline) opens the issue view for the selected session: header `<GitHub|GitLab> · <root basename>`, `更新於 HH:MM:SS`, 重新整理, and ← back to the session panel.
- Groups in board order, then `（無狀態）`; empty groups hidden; issues ascending by id; header `<status>（n）` coloured from the board; the done status dimmed and collapsed on first render; tapping a header toggles it.
- Issue row: `#<id>` link to `url` (new tab, `rel="noopener"`; plain text when `url` is empty), title text, ▶ button, then one line per matching session (`↪ <label> · <status>`) that selects that session.
- ▶ sends `create` to the view's host with `target` = the session the view was opened from, `text` = `#<id> <title>` cut to 64 characters (first 63 + `…` when longer), `issue` = id; shows `建立中…`; on `ok` selects `data.address`; on failure shows the error code in the view.
- Loading shows `讀取中…`; failure shows `<error>: <detail>`; zero issues shows `沒有指派給你的 open issue。`.
- Every agent-supplied string is rendered with `textContent`; a colour is applied only when it matches `^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$`.

**In scope:** the files listed in the proposal's Impact. **Out of scope:** the Non-Goals above; changes to `read`, `send`, `key`, `watch`; the launchd plist.

**Acceptance:** `npm test` passes in `agent/` and `worker/`, with new tests covering each scenario in the delta specs; a manual run on a host lists issues for a GitHub repository session, and ▶ starts a session whose first message is the fixed prompt.

## Risks / Trade-offs

- [The login shell runs the owner's zsh startup files on each tool call] → Same exposure as `create` today; calls happen only on explicit Issues, 重新整理 and ▶ taps.
- [Anyone passing Access sees issue titles of the owner's repositories and can start sessions with a read-issue prompt] → Same trust boundary as reading session screens; the prompt text is fixed, and the new session still asks for tool approval unless the owner's defaults say otherwise.
- [`gh` or `glab` missing or not logged in on a host] → `issues_failed` with the CLI's stderr, shown in the view.
- [An issue title carries markup or control characters] → stripped on the agent, rendered with `textContent` in the browser.

## Migration Plan

Deploy the worker (`npm run deploy` in `worker/`) and restart both host agents (launchd). Old agents answer `issues` with `action_not_allowed` and ignore `issue` on `create`, so the deploy order does not break existing features. Rollback: redeploy the previous worker and agent commit.

## Open Questions

None.
