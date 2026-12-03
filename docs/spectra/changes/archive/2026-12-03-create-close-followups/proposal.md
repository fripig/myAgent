## Why

`/spectra-verify workspace-new-session` (2026-12-03) found no blocker but listed follow-ups: the code checks a `create` name before the target although the spec "Create a Claude Code session beside an existing one" says after; the create form stays on screen after the grouping leaves workspace; and three spec scenarios rely only on a manual browser check ("Two taps close a session", "Single tap does nothing", the form or panel staying open on "Refused create" / "Close refused"), plus no test that a successful `create` is followed by a fresh snapshot. This change brings the code in line with the existing specs and adds the missing tests.

## What Changes

- `agent/src/allowlist.ts`: validate the `create` session name after the live-target check, so a `create` for shell terminal `t2` with a bad name answers `target_not_allowed`, as the spec orders it.
- `worker/src/dashboard/model.ts`: two pure helpers used by `worker/src/dashboard/main.ts` — `armStep(state, now)` deciding whether a 關閉 tap arms, fires or re-arms within 3 s, and `afterCreate(r)` / `afterClose(r)` deciding whether the form or panel closes after a result — so that behaviour is testable with `node --test`.
- `worker/src/dashboard/main.ts`: use those helpers, and close the create form when the grouping changes away from workspace.
- Tests: `agent/test/connection.test.ts` gains the snapshot-after-create case; `agent/test/allowlist.test.ts` gains the check-order case; `worker/test/create.test.ts` gains the arming and after-result cases.
- `docs/spectra/changes/archive/2026-12-03-workspace-new-session/design.md` is left as archived; the "no working directory" failure is recorded in this proposal instead: when the sibling's `hc get` record has neither a claude `foreground.cwd` nor a `cwd`, the agent answers `hc_failed` with detail `no working directory for target`.

## Non-Goals (optional)

- No new requirement text and no change to any spec under `docs/spectra/specs/`.
- No browser automation framework; the DOM wiring stays covered by the local `wrangler dev` check.
- No change to the hub, Access or the launchd setup.

## Impact

- Affected specs: none
- Affected code:
  - New: (none)
  - Modified: agent/src/allowlist.ts, agent/test/allowlist.test.ts, agent/test/connection.test.ts, worker/src/dashboard/model.ts, worker/src/dashboard/main.ts, worker/test/create.test.ts
  - Removed: (none)
- Compatibility: no capability-level observable behavior changes; the only visible difference is the error code for a `create` that is both off-target and badly named, now matching the spec. Rollout needs a Worker deploy and the agent copied to the macmini with both agents restarted.
