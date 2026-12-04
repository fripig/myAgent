## Why

The owner drives work through Spectra changes and, on the desktop, uses the Herdr app mod `spectra-viewer` (repository `~/git/sideproject/herdr-mod-spectra-viewer`) to see a project's active, parked and archived changes with task progress, read their documents, and type `/spectra-*` commands into a session. From the phone dashboard the owner can drive the same Claude Code sessions but cannot see which changes exist, how far their tasks are, or what a proposal says, so every `/spectra-apply <name>` has to be typed from memory.

## What Changes

- Host agent gains a read-only action `spectra`: for a live Claude Code target it finds the repository root and git common directory with `git`, resolves the spec directory from `<root>/.spectra.yaml` (`spec_dir`, default `openspec`), and replies with the active, parked and archived changes — name, task progress from `tasks.md`, proposer and creation date from `.openspec.yaml`, last Markdown modification time, and the list of Markdown documents.
- Host agent gains a read-only action `spectra-doc`: for a live Claude Code target and a document reference `<group>/<change>/<file>` in `text`, it returns the text of that one Markdown file, only when the file resolves (after following symlinks) inside that group's changes folder and is at most a fixed size.
- New error code `spectra_failed` for git failures, an unreadable spec directory, a refused document reference and an oversized or missing document.
- Dashboard: the session panel gets a `Spectra` button that opens a change view for that session's project — three groups (archived collapsed by default), progress and proposer per change, sort by modified / created / name, name filter, proposer filter, a document reader that renders Markdown as plain DOM, and per-change buttons `discuss`, `apply`, `ingest`, `archive`, `commit` that put `/spectra-<command> <name>` into the session's prompt box without sending it, plus a copy-name button.

## Non-Goals (optional)

Recorded in design.md.

## Capabilities

### New Capabilities

- `spectra-viewer`: listing a session project's Spectra changes in the dashboard, reading their documents, and preparing `/spectra-*` commands in the session's prompt box

### Modified Capabilities

- `host-agent`: action allowlist gains `spectra` and `spectra-doc`; the target check covers them; new requirements for listing changes and reading one change document

## Impact

- Affected specs: new `spectra-viewer`; modified `host-agent`
- Affected code:
  - shared/protocol.ts (action list, `spectra_failed`, limits, change and document types)
  - agent/src/spectra.ts (new: root and common-dir lookup, spec_dir resolution, scan, task progress and metadata parsing, document read with path confinement)
  - agent/src/issues.ts (two more fixed `git rev-parse` steps in the tool step table)
  - agent/src/allowlist.ts (`spectra` and `spectra-doc` dispatch)
  - worker/src/dashboard/spectra.ts (new: sorting, filtering, command text, Markdown block parser)
  - worker/src/dashboard/main.ts, worker/public/index.html, worker/public/style.css (change view and document reader)
  - worker/package.json (new test file in the `node --test` list)
  - README.md (security model: the agent now reads Markdown files and `.spectra.yaml` inside a session repository's Spectra folders)
- Tests: agent/test/spectra.test.ts, agent/test/allowlist.test.ts, worker/test/spectra.test.ts
- The relay hub is unchanged: `spectra-doc` carries its reference in `text`, which the hub already forwards unchanged.
