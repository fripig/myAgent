## Context

The dashboard (worker/src/dashboard/main.ts) already has one per-session side view, the issue view: the session panel's `Issues` button sends `issues` for the selected session, the host agent runs fixed `git`/`gh`/`glab` argv through `/bin/zsh -lc 'exec "$@"' csr` in that session's directory, and the view replaces the session panel until ← returns. This change adds a second side view of the same shape for Spectra changes, modelled on the Herdr app mod `spectra-viewer` (`~/git/sideproject/herdr-mod-spectra-viewer`, files `mods/spectra-viewer/logic.js` and `main.js`).

What the mod does that matters here: it resolves the spec directory from `.spectra.yaml` (`spec_dir`, default `openspec`, refusing values outside the root), scans three groups — active `<spec_dir>/changes/*` (minus `archive`), archived `<spec_dir>/changes/archive/*`, parked `<git common dir>/spectra-app/changes/*` — reads task progress from `tasks.md` checkboxes outside fenced code, proposer and creation date from `.openspec.yaml`, lists Markdown files per change with their modification times, renders a document as Markdown, and types `/spectra-<command> <name>` into a terminal without pressing Enter.

Constraints: the host agent is the security boundary (agent/src/allowlist.ts re-checks everything); the agent has no runtime dependencies and runs TypeScript directly on Node 26; the dashboard writes untrusted text only through `textContent`; the hub forwards `target`, `text`, `key`, `mouse` unchanged and `issue` only when numeric.

## Goals / Non-Goals

**Goals:**

- From a selected session, list that repository's active, parked and archived Spectra changes with task progress, proposer and dates.
- Read any Markdown document of a listed change on the phone.
- Prepare `/spectra-discuss|apply|ingest|archive|commit <name>` in the session's prompt box with one tap, leaving sending to the owner.
- Keep the agent's new file access limited to Markdown files inside the three changes folders plus `.spectra.yaml`.

**Non-Goals:**

- No live watching of the spec folders and no periodic rescans; the view refreshes on open and on 重新整理. (The mod watches; over the relay a push channel would need a new frame type for little gain.)
- No reading of `docs/spectra/specs/*` capability specs or any file outside the changes folders.
- No change edits, park/unpark, or running the `spectra` CLI.
- No sending commands directly to the session; the prompt box is filled and the existing 送出 button sends.
- No remote (machine-link) sessions: targets stay local like every other action.
- No multi-select copy and no context menus.

## Decisions

### Two read-only agent actions instead of one

`spectra` returns the listing (names, progress, metadata, document names — no document text); `spectra-doc` returns one document. Alternative: return every document's text in the listing. Rejected: an archive with hundreds of changes would push megabytes through the relay on each open, while the owner reads one document at a time.

### Repository and parked folder from fixed git argv

The agent adds two steps to the existing fixed tool table in agent/src/issues.ts and runs them through the same `/bin/zsh -lc 'exec "$@"' csr git …` runner with the same 12000 ms timeout and 1 MiB cap:

| Step | Program | Arguments | cwd |
| ---- | ------- | --------- | --- |
| root | git | `rev-parse --show-toplevel` | session directory |
| commonDir | git | `rev-parse --path-format=absolute --git-common-dir` | root |

`--path-format=absolute` makes a worktree's common dir absolute (plain `--git-common-dir` prints a relative `.git`). The parked folder is `<commonDir>/spectra-app/changes`. When the commonDir step fails, the parked group is empty (not an error), as in the mod when there is no git dir.

### Scan with Node fs, not the mod's shell script

The mod scans with one `sh` script because Herdr mods can only exec; the agent can use `node:fs/promises` directly, which avoids adding `sh`, `find`, `stat`, `awk` to the allowed programs. The scan uses `readdir` with `withFileTypes` and `lstat`, never follows a directory symlink while walking, and only collects files ending in `.md` plus the contents of `tasks.md` and `.openspec.yaml`.

### Spec directory resolution follows Spectra's rule

`spec_dir` is read from `<root>/.spectra.yaml` as a top-level plain scalar (quotes and trailing `# comment` removed). Absent file or key → `openspec`. A value that is not a plain scalar, empty, absolute, or resolves outside root → `openspec` plus a `warning` (`notString`, `empty`, `outside`). This copies the mod's `resolveSpecDir` and `yamlScalar` behaviour; the folders on disk are never consulted to guess.

### Document reference carried in `text` and confined by realpath

`spectra-doc` takes `text` = `<group>/<change>/<file>` where `group` is `active`, `parked` or `archived`, `change` is one path segment, and `file` is one or more segments ending in `.md` (for example `active/dashboard-spectra-viewer/specs/spectra-viewer/spec.md`). The agent rebuilds the group's base folder itself from the same root/spec_dir/commonDir lookups, joins the reference, and then requires `realpath(file)` to start with `realpath(base) + "/"`, the target to be a regular file, and its size to be at most `LIMITS.spectraDocMaxBytes`. Segments that are empty, `.` or `..`, contain a control character or a backslash, an active change named `archive`, a reference longer than 512 characters, and any file not ending in `.md` are refused before touching the disk. Alternative: a new `path` field on `CmdFrame`. Rejected: it would need a hub change and a relay-hub spec change while `text` is already forwarded unchanged and validated per action by the agent.

### New error code and its timeout

All failures of both actions use `spectra_failed` with a detail of at most 500 characters: `no working directory for target`, `not a git repository`, `bad document reference`, `document not found`, `document too large`, `document outside changes folder`, `spec directory unreadable`. The dashboard waits `LIMITS.spectraResultTimeoutMs` = 20000 ms (estimate: two sequential git calls under 1 s each plus a filesystem scan; to be measured in the end-to-end task).

### Result size caps

`LIMITS.maxSpectraChanges` = 1000 changes across all groups and `LIMITS.maxSpectraDocs` = 100 documents per change; beyond that the reply sets `truncated: true`. `LIMITS.spectraDocMaxBytes` = 262144 (256 KiB). These are estimates sized for this repository (11 changes, largest Markdown file well under 64 KiB at time of writing) and for archives an order of magnitude larger; the end-to-end task records the measured listing size. The archived group is filled last so truncation drops archived changes first.

### Markdown rendered from a block parser into DOM nodes

worker/src/dashboard/spectra.ts parses Markdown into blocks (heading level 1–6, paragraph, bullet or numbered list item with optional checkbox state, fenced code, table rows as plain lines, horizontal rule) with inline spans for `code`, **bold** and links shown as text. main.ts creates elements and assigns every string with `textContent`; no `innerHTML`, no link navigation. Alternative: bundle a Markdown library. Rejected: adds a dependency and an HTML sanitising problem for a reader that only needs structure.

### Command buttons fill the session prompt box

Pressing `discuss`, `apply`, `ingest`, `archive` or `commit` sets the session panel's `#prompt` value to `/spectra-<command> <name>` (replacing what was there), closes the Spectra view, and focuses the prompt box with the caret at the end. The owner presses the existing 送出 to send it through the existing `send` action, so no new agent capability is needed. Archived changes show no command buttons. `複製名稱` writes the bare name with `navigator.clipboard.writeText` and shows `已複製` or `無法複製`.

### View state and preferences

The Spectra view follows the issue view's pattern: it replaces the session panel, remembers host and target of the session it was opened from, ignores stale results via a sequence number, and closes when another session is selected. Sort (`modified` default, `created`, `name`) and the collapsed groups are stored under localStorage key `csr.spectra`; the name filter and proposer choice are not stored. The archived group starts collapsed when nothing is stored.

## Implementation Contract

**Behavior in scope:**

- Agent `spectra` reply `data`: `{ root: string, specDir: string /* relative to root */, warning?: "notString" | "empty" | "outside", truncated: boolean, active: SpectraChange[], parked: SpectraChange[], archived: SpectraChange[] }` where `SpectraChange = { name: string, progress: { complete: number, total: number } | null, proposer: string | null, createdAt: string | null /* YYYY-MM-DD */, modifiedAt: number | null /* ms, newest .md mtime */, docs: string[] /* paths relative to the change folder, sorted: proposal.md, design.md, tasks.md first, then specs/…, then the rest alphabetically */ }`.
- Agent `spectra-doc` reply `data`: `{ ref: string, text: string, modifiedAt: number }`.
- Task progress counts lines matching `^[-*+]\s+\[( |x|X)\]` after trimming leading space, outside fenced code (``` or ~~~, closed by the same fence character); zero counted → `null`.
- Proposer = `created_by` text before `<`, trimmed; empty → `null`. createdAt = the `YYYY-MM-DD` prefix of `created` when followed by end or `T`.
- Dashboard status colour per change: no progress → draft (grey), 0 complete → not started, all complete → complete, otherwise in progress.
- Both actions pass the existing live-local-Claude-Code target check before any git call or file read.

**Acceptance:** agent/test/spectra.test.ts and agent/test/allowlist.test.ts cover every scenario in the host-agent delta spec with a fake tool runner and a temporary directory tree (including a symlink escaping the changes folder); worker/test/spectra.test.ts covers sorting, filtering, command text and the Markdown block parser examples in the spectra-viewer spec; `npm run typecheck`, `npm test` in `worker/` and `npm test` in `agent/` pass; the end-to-end task records listing size and duration on this repository.

**Out of scope:** anything listed under Non-Goals; changes to worker/src/hub.ts.

## Risks / Trade-offs

- [Anyone passing Access can read every Markdown file in a session repository's Spectra changes folders, including parked drafts] → Same trust level as reading the session's screen; README security model states it; confinement by realpath blocks symlinks out of those folders.
- [Large archives make the listing slow or big] → Caps with `truncated`, archived filled last; measured in the end-to-end task before widening.
- [Replacing the prompt box text loses a draft the owner had typed] → The command text is short and visible immediately in the box; accepted for parity with the mod, which types over the prompt line's start.
- [`--path-format=absolute` needs git 2.31 or newer] → Both hosts run a recent git; on failure the parked group is just empty.

## Migration Plan

Deploy the worker (new dashboard bundle) and restart each host agent. An old agent answers `spectra` with `action_not_allowed`, which the view shows as an error, so the order does not matter. Rollback: redeploy the previous worker and agent commit.

## Open Questions

None.
