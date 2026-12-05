## 1. Protocol and config

- [x] 1.1 Extend shared/protocol.ts with `CmdFrame.launcher`, `SnapshotFrame.launchers`/`defaultLauncher`, `Terminal.launcher` and the `launcher_not_allowed` error code (design: "launcher_not_allowed error code", "Snapshot carries the host's options"); verified by `npm run typecheck` in agent/ and worker/ passing.
- [x] 1.2 [after: 1.1] Implement "Launch options in the host config" in a new agent/src/launchers.ts: parse and validate `launchers`/`defaultLauncher` with the built-in `claude` fallback, classify Claude vs tagged launchers, and make agent/src/main.ts exit at start with a message naming the bad field (design: "Launch options live in agent.json and only ids cross the wire"); verified by a new agent/test/launchers.test.ts covering every row of the "config checks" example.

## 2. Host agent

- [x] 2.1 [after: 1.2] Add `hc ls --json --label csr.launcher=<id>` and the two create argv forms to the Hc wrapper in agent/src/hc.ts — Claude launchers keep `exec claude "$@"` with their extra arguments before `-n`/prompt, tagged launchers use `exec "$@"` with `--label csr.launcher` and `--label csr.name` (design: "Claude options keep the fixed claude script", "Other options are tagged with herdr-core labels"); verified by agent/test/hc.test.ts asserting the exact argv for the built-in, `claude-opus` and `codex` launchers and that the built-in argv is unchanged.
- [x] 2.2 [after: 2.1] Apply "Target restricted to live local Claude Code terminals" with tagged terminals in `handleCmd` (agent/src/allowlist.ts), using label-filtered ls only for configured tagged ids (design: "Tagged terminals found with label-filtered ls"); verified by agent/test/allowlist.test.ts cases "Tagged Codex terminal allowed", "Tag of an unconfigured launcher refused" and the existing shell-refusal cases still passing.
- [x] 2.3 [after: 2.2] Apply "Create a Claude Code session beside an existing one" launcher resolution: default launcher, built-in Claude for `issue`, `launcher_not_allowed` for unknown ids and tagged+issue, cap counting both kinds; verified by agent/test/allowlist.test.ts cases "Codex session created", "Claude launcher with arguments", "Default launcher used", "Unknown launcher refused", "Issue with a tagged launcher refused", "Issue without launcher uses Claude" and "Cap reached".
- [x] 2.4 [after: 2.1] Apply "Throttled status streaming of local terminals" for launchers: snapshots carry `launchers` (id and label only) and `defaultLauncher`, tagged terminals get `launcher` and `name` from `csr.name`, status merges keep `launcher`, and the built-in config runs no labelled ls (agent/src/agent.ts, agent/src/status.ts, agent/src/terminals.ts); verified by agent/test/connection.test.ts cases "Snapshot advertises launchers and tags terminals" and "Built-in config makes no label queries".

## 3. Relay hub

- [x] 3.1 [after: 1.1] Apply "Command routing and results" and "Status fan-out and last snapshot per host" in worker/src/hub.ts: forward `launcher` only when it is a string, keep `launchers`/`defaultLauncher` in broadcast and stored snapshots; verified by worker/test/hub.test.ts cases "Launcher id forwarded", "Non-string launcher dropped" and "Launch options replayed".

## 4. Dashboard

- [x] 4.1 [after: 3.1] Apply "Sessions grouped by a selectable key and labelled by Herdr name" for tagged rows in worker/src/dashboard/model.ts and the row rendering in worker/src/dashboard/main.ts (launcher label after the host, status `?`), and include tagged rows in the issue view's session links (worker/src/dashboard/issues.ts); verified by worker/test/grouping.test.ts case "Tagged Codex session listed" and an issues.test.ts case linking a tagged row.
- [x] 4.2 [after: 4.1] Apply "Create a session from a workspace group" agent select: options per host from its snapshot, default preselected, rebuilt on host change, `launcher` sent only when shown, error shown on `launcher_not_allowed` (worker/public/index.html, worker/src/dashboard/main.ts, pure helpers in model.ts); verified by worker/test/create.test.ts cases "Choose Codex", "Host change rebuilds the agent select" and "Launcher refused".
- [x] 4.3 [after: 4.2] Make demo/mock-agent.mjs advertise `launchers` (`claude`, `codex`) on one mock host with a tagged `codex` terminal, and extend demo/check.mjs to assert the tagged row and the agent select; verified by `demo/run.sh check` exiting 0.

## 5. Docs and full verification

- [x] 5.1 [after: 2.4, 4.2] Document launch options in docs/setup.md (agent.json example, absolute paths for CLIs outside the login PATH, first-run screens answered from the live screen) and in README.md's create and risk sections; verified by content review that the example matches the design's Implementation Contract config.
- [x] 5.2 [after: 5.1, 4.3] Run the full suites — agent `npm test`, worker `npm run typecheck`, `npx vitest run` and node tests — and `demo/run.sh check`, and report their actual output; verified by all passing with 0 failures.
