## Context

The issue view (`worker/src/dashboard/main.ts` `openIssues`/`loadIssues`/`renderIssues`, pure logic in `worker/src/dashboard/issues.ts`) sends `issues` for a session and renders the reply grouped by board status. The host agent (`agent/src/issues.ts` `listIssues`) runs the fixed argv `TOOL_STEPS.github` (`gh issue list --assignee @me ...`) or `TOOL_STEPS.gitlab` (`glab issue list --assignee=@me ...`) and maps each issue in `toItem`, reading labels only to pick the status. The hub (`worker/src/hub.ts`) copies a fixed set of `cmd` fields to the agent.

## Goals / Non-Goals

**Goals:**

- A `全部 open` tab beside the current assigned list.
- Keyword and label filters applied to whichever tab is shown.
- Old agents keep working for the assigned tab.

**Non-Goals:**

- Closed issues, assignee display, paging beyond 100, saving filters across closing the view.

## Decisions

### Scope as a fixed choice between two argv sets

`cmd` gains `scope?: "all"`. The hub forwards `scope` only when it equals `"all"`. The agent picks `TOOL_STEPS.github`/`gitlab` (unchanged, assigned) or new `TOOL_STEPS.githubAll`/`gitlabAll` (same arguments without the assignee pair). No frame value ever becomes an argument; any other `scope` value means assigned. Alternative considered: pass the assignee as a string — rejected, it would put frame text into argv.

### Labels and scope in the reply

`IssueItem` gains `labels: string[]` (control characters removed, empty names dropped, at most 20 per issue, each at most 50 characters) and `IssuesData` gains `scope: "mine" | "all"`. The dashboard accepts a reply without them (old agent): `labels` defaults to `[]`, `scope` to `"mine"`. When the `全部 open` tab gets a reply whose scope is not `"all"`, the view shows `這台主機的 agent 版本太舊，不支援「全部 open」。` instead of the list, so an assigned list is never shown under the wrong tab.

### One loaded list per tab, filters shared

The view keeps one result per tab (data, error, fetched time, request sequence). Switching to a tab that has never loaded sends `issues` for it; switching back shows the kept result; 重新整理 reloads only the shown tab. The keyword, the selected labels and the collapsed groups belong to the view and apply to both tabs. Filtering is a pure function `filterIssues(issues, { query, labels })` in `issues.ts`, applied before `groupIssues`, so group counts show filtered counts.

### Filter rules

- Keyword: trimmed and lower-cased; empty matches everything; otherwise an issue matches when its lower-cased title contains it or `#<id>` contains it (so `#12` and `12` both find issue 12, and `12` also finds #120).
- Labels: chips list every distinct label of the shown tab's issues that is not a board status, A→Z with the count of issues carrying it. Selected labels match an issue carrying any of them; none selected matches everything. A selected label that no longer appears in the shown tab stays selected and is shown as a chip with count 0, so it can be cleared.
- Empty result with active filters shows `沒有符合篩選的 issue。`; empty lists without filters show `沒有指派給你的 open issue。` (指派給我) or `沒有 open issue。` (全部 open).

## Risks / Trade-offs

- [`全部 open` on a busy repository is cut at 100] → same cap as today; the non-goal is recorded.
- [Hosts updated at different times] → Worker deploys first and treats missing fields as defaults; the too-old message names the cause.

## Implementation Contract

- Agent: `listIssues(dir, tool, read, scope)` with `scope: "mine" | "all"`; `allowlist.ts` passes `cmd.scope === "all" ? "all" : "mine"`.
- Hub: forwards `scope` only when it is the string `"all"`.
- Dashboard: `asIssuesData` accepts and normalises missing `labels`/`scope`; `filterIssues` and `labelChips` are pure and tested; tabs are `button`s with `role="tab"` and `aria-selected`, inside `role="tablist"` labelled `Issue 範圍`.
