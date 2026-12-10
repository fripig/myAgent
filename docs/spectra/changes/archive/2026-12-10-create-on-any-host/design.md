## Context

`create` today always starts the new session beside a live sibling terminal on the same host: the host agent reads the sibling's directory with `hc get` and copies its `herdr.space` label. The dashboard therefore offers a host only when the workspace group has a row on that host (`createHostsFor` in the dashboard model), and the issue view's ▶ always targets the session the view was opened from. The owner runs the same projects on more than one computer (`macbook`, `macmini`) and wants to start a session for a project, or for an issue, on a computer where no session for it is running yet.

The browser frame must stay unable to name a program, arguments, labels or prompt text. A directory is a new browser-supplied value, so the agent has to check it.

## Goals / Non-Goals

**Goals:**

- Start a session on any online host from a workspace group's "＋" form.
- Start a session for an issue on any online host from the issue view.
- Keep today's sibling-based `create` unchanged for hosts that do have a row in the group (or the issue view's own host).
- Refuse any directory that is not an existing directory under the agent user's home directory.

**Non-Goals:**

- Placing the new session into a Herdr workspace on the other host (no `herdr.space` label is set; Herdr decides where it appears).
- Cloning a repository or creating the directory when it does not exist on the chosen host.
- A directory browser or a per-host project list in the agent config (rejected: more config and UI for a single-owner tool; a prefilled text field covers the common case of identical paths).
- Choosing a launcher in the issue view (issues always use Claude, as today).

## Decisions

### `create` carries either `target` or `cwd`

A `create` with a string `cwd` and no `target` skips the target check and uses the checked directory; a `create` with both is refused with `cwd_not_allowed`, so there is one source of the directory per command. Alternative considered: pick "any live session on that host" as a pseudo-sibling — rejected because it would start the session in an unrelated directory and Herdr space.

### Directory check on the agent

The agent accepts `cwd` only when it is a string of 1–1024 characters with no control characters that starts with `/`, then resolves it with `realpath`; the resolved path must be a directory and must equal the resolved home directory or start with it followed by `/`. The resolved path is what goes to `hc run --cwd`. Any failure replies `cwd_not_allowed` without running `hc run`. Resolving symlinks before the prefix test stops `~/link-to-/etc` from escaping. The home directory comes from `os.homedir()` in `agent/src/main.ts` and is passed into the command handler so tests can inject it.

### Dashboard prefill

- "＋" form: the directory field is prefilled with the `dir` of the group's first row in shown order (the row on another host), else that row's `cwd`, because the owner keeps projects at the same path on each machine.
- Issue view: prefilled with the issue list's `root` (the repository root on the view's host).

The owner can edit the field before sending. 建立 / ▶ are disabled while the shown directory field is empty after trimming.

### Claude Code directory in snapshots

**Supersedes** the first version of "Dashboard prefill", which used the row's `cwd`. The live check on 2026-12-10 showed `hc ls` `cwd` is the terminal's shell directory (`/Users/yungfuyen/git/pts/newssite` for the myAgent session), while `create` beside that session uses Claude Code's own directory (`foreground.cwd`, `/Users/yungfuyen/git/sideproject/myAgent`). The prefill must match what `create` would use.

The agent adds `dir` to each local Claude Code terminal in snapshots: the directory `create` takes from `hc get` (`foreground.cwd` when the foreground `argv[0]` ends in `claude`, else the record's `cwd`; the existing `siblingDir`). `hc ls` has no foreground, so this needs `hc get`. The agent already runs `hc get` for a new Claude Code terminal to find its recap pid; it caches the result per address from any successful `hc get` of that terminal (a directory, or none — so a record without one is not re-read every snapshot; a failed `hc get` is retried), runs `hc get` for `dir` only when nothing is cached, and drops the entry when the address leaves `hc ls`. A Claude Code process cannot change its own working directory, so a cached `dir` stays right while the terminal lives (a restarted Claude Code in the same terminal is re-read when the recap lookup runs `hc get` again).

Alternatives considered: replace `cwd` with Claude's directory (rejected: issue matching, search and labels read `cwd` today and are out of scope); ask the agent on demand when the form opens (rejected: an extra round trip and a new action for a prefill).

### Host lists

Both selects list every online host A→Z. The "＋" form preselects the first host that has a row in the group (today's default); the issue view preselects the view's host. A select is shown only when more than one host is online. "＋" appears on a workspace group header whenever at least one host is online.

## Implementation Contract

**Protocol:** `CmdFrame` gains `cwd?: string`. The hub forwards `cwd` only when it is a string (same rule as `launcher`).

**Agent `create` behavior (in order):** text check → issue check → launcher resolution → if `cwd` present: reject when `target` is also present, then directory check (`cwd_not_allowed`); else today's target check → session limit (`session_limit`) → directory: checked `cwd` or sibling directory → issue prompt from that directory's provider → `hc run` with `--label herdr.space=<id>` only in the sibling case. Success reply and fresh snapshot are unchanged.

**Dashboard create form:** host select over all online hosts; host with a row in the group → sends `target` (first row of that host) as today; host without → shows 目錄 field and sends `cwd` (trimmed). On success selects `data.address` on the chosen host.

**Snapshot `dir`:** `Terminal` gains `dir?: string`, set only for local `claude-code` terminals when `hc get` gave a directory; a failed `hc get` leaves it out and the snapshot is still sent. A `status` event merged into a terminal keeps its `dir`. The dashboard `Row` gains `dir?: string`; the "＋" prefill is `rows[0].dir ?? rows[0].cwd`.

**Issue view:** host select over all online hosts (view's host preselected) shown when more than one is online; another host → 目錄 field prefilled with `root`; ▶ sends `{ action: "create", host: <chosen>, cwd, text, issue }`; view's host → today's command with `target`. On success selects `data.address` on the chosen host.

**Acceptance:** agent tests cover the snapshot `dir` (cached, one `hc get` per terminal, dropped when unlisted, kept across a status event); dashboard tests cover a prefill from `dir`; agent tests also cover the cwd accept/refuse table and the `hc run` argv without a space label; hub test covers forwarding/dropping `cwd`; dashboard model tests cover host lists, which hosts need a directory, and the params built for each case; demo/run.sh check passes after the UI change.

**In scope:** the four specs above and their code. **Out of scope:** everything in Non-Goals; `issues`, `spectra`, `close` stay target-only; `cwd` keeps its meaning (terminal directory) everywhere else, including issue matching, search and labels.

## Risks / Trade-offs

- [`dir` costs one `hc get` per new Claude Code terminal] → shared with the recap lookup's `hc get` and cached per address, so the steady state adds no calls (estimate; the count of `hc get` calls per snapshot is asserted in the agent test).

- [A browser-supplied directory widens what the dashboard can influence] → limited to existing directories under home, resolved through symlinks; the program and arguments still come only from the host config.
- [Path differs between machines, so the prefill is wrong] → the agent refuses a missing directory with `cwd_not_allowed` and the form stays open for editing.
- [New session lands outside the expected Herdr workspace on the other host] → accepted; documented as a Non-Goal.
- [Older agent receives `create` with `cwd` and no `target`] → it replies `target_not_allowed`; nothing starts.

## Migration Plan

Deploy the host agents first (they accept both forms), then the Worker. Rollback: redeploy the previous Worker; agents keep accepting the old form.

## Open Questions

(none)
