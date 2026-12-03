## Context

The owner runs Claude Code inside the Herdr desktop app. The app's engine is herdr-core, whose CLI is `hc` (version 0.1.22 at the time of writing, installed at `~/.local/bin/herdr-core`). Running `hc ls --json` on this MacBook on 2026-12-03 returned 28 live terminals: 24 on this MacBook and 4 on the macmini. herdr-core reaches the macmini over its own SSH link (`hc machine ls` shows `macmini` as `connected`), and remote terminals appear with addresses such as `macmini/t1`. Each terminal record carries `address`, `agent` (`claude-code` or `zsh` in the observed output), `cwd`, `state`, `status` (observed values: `idle`, `working`, `done`), `turn`, and `where`, which is the Herdr workspace/tab title (for example `newssite / #303 GeneApi …`).

`hc` already provides everything needed to drive a session: `hc read <t>` (screen and history), `hc send <t> <text>` (paste and press enter), `hc keys <t> <keys...>` (enter, esc, up, ctrl+c, …), `hc interrupt <t>`, and `hc events --json` (one JSON line per state change).

The owner already uses Claude Code Remote Control, but finds it hard to locate the right session among many, cannot see which one is waiting for an approval, and cannot tell machines apart. The owner rejected two alternatives during discussion. A read-only dashboard was rejected because it still forces switching apps. Ovis or a full web terminal was rejected as too complex and too exposed. The owner requires no inbound network exposure. The owner's Cloudflare account is on the Workers Paid plan, so Free-plan request limits do not constrain this design.

Local tooling verified on 2026-12-03: Node v26.14.0, Bun 1.3.11, wrangler 4.170.0.

## Goals / Non-Goals

**Goals:**

- One web page, reachable from a phone or desktop browser, that lists every Claude Code session on every Herdr-connected machine by its workspace/tab name and pins sessions needing input on top.
- Answer an approval prompt, send a prompt, or interrupt a session from that page without opening another app.
- No inbound ports on any computer; each host agent only dials out.
- Support several host computers from the start (initially this MacBook and the macmini), so that one computer sleeping does not take the other's sessions offline.
- If the web page or Worker is compromised, the attacker can only do what the six allowed actions allow on `claude-code` terminals.

**Non-Goals:**

- A general shell or full interactive terminal in the browser (no `hc attach`, no input to `zsh` or other non-Claude terminals). The owner handles sudo/ssh/login prompts at the computer.
- File access, command execution, or template runs (`hc exec`, `hc file`, `hc run` are never called).
- Starting new sessions from the web page.
- A chat-style transcript view; the page shows the terminal screen text from `hc read`.
- Push notifications, multiple users, sharing.
- Replacing Claude Code Remote Control; it stays available.

## Decisions

### Host agent drives herdr-core through the hc CLI

The agent shells out to `hc` (`hc ls --json`, `hc events --json`, `hc read`, `hc send`, `hc keys`, `hc interrupt`) with arguments passed as an argv array (no shell string). Alternative considered: the herdr server's socket API (`herdr agent …`). Rejected because the owner's sessions live in herdr-core (Herdr app), not in the herdr server. A second alternative was one PTY per session running `hc attach`. Rejected because it reintroduces a full terminal, which is a non-goal.

### One host agent per computer, reporting only local terminals

Every computer that runs Claude Code in Herdr runs its own host agent. Each agent reports and acts on only its own local terminals, which are the `hc ls` entries whose `address` has no `/`. Entries such as `macmini/t1`, which this MacBook's herdr-core sees over its machine link, are dropped so that no session appears twice. The hub routes each command to the agent of the command's `host`. Task 1.4 measured the facts behind this: this MacBook sleeps after 1 idle minute, and while it sleeps nothing it hosts is reachable. The macmini never sleeps, but its herdr-core has no machine links, so it cannot see this MacBook's terminals. Alternatives considered: a single agent on this MacBook, which loses both machines whenever it sleeps; a single agent on the macmini with this MacBook added over SSH, which needs Remote Login on this MacBook. The owner chose one agent per computer on 2026-12-03.

### Six-action allowlist enforced in the host agent

The agent accepts only `list`, `read`, `send`, `key`, `interrupt`, and agent-initiated status streaming. Before every `read`, `send`, `key`, or `interrupt` it re-resolves the target with `hc ls --json` and requires `agent == "claude-code"` and `state == "live"`. It never trusts the dashboard's copy. Keys are limited to the set in the Implementation Contract. Enforcement lives in the agent, not the Worker, so that a compromised Worker still cannot exceed it. Alternative: enforcing in the Worker, rejected for that reason.

### Single hub Durable Object with WebSocket Hibernation

One Durable Object instance, named `hub` and SQLite-backed (the storage backend Cloudflare recommends for new Durable Object classes), holds the agent sockets (tags `agent` and `host:<id>`) and browser sockets (tag `ui`) via `ctx.acceptWebSocket`. It never uses `ws.accept()`, so idle connections accrue no duration charges. Keepalive pings use `setWebSocketAutoResponse` so they do not wake the object. The last snapshot of each host is kept in DO storage so a newly opened page renders immediately. Alternative: polling over HTTP with KV, rejected because answering approvals needs low latency, and polling keeps the agent sending requests even when nothing changes.

### Cloudflare Access for browsers, bearer token plus Access service token for the agent

The whole Worker hostname sits behind one Access application. Browsers pass the owner-email policy. Agents pass with an Access service token (`CF-Access-Client-Id` / `CF-Access-Client-Secret` headers). The Worker additionally verifies the `Cf-Access-Jwt-Assertion` JWT (team-domain JWKS, application AUD) on every request. On `/agent` it also requires `Authorization: Bearer <token>`, where the token must equal, by constant-time comparison, one value of the Worker secret `AGENT_TOKENS`. That secret is a JSON object mapping host id to token, for example `{ "macbook": "…", "macmini": "…" }`. The matched entry decides the connection's host id, so an agent cannot claim another host, and one host's token can be rotated alone. Because the service token passes the same Access application, the Worker also requires an `email` claim in the JWT for every path except `/agent`: a service-token JWT carries `common_name` and no `email`, so the token stored on the two computers cannot open the dashboard or `/ws` and drive the other computer's sessions. The JWT check can be disabled only by the `DEV_SKIP_ACCESS=1` variable for `wrangler dev`. The deploy configuration never sets it. Alternative: an Access bypass rule for `/agent` with only the bearer token, rejected because it leaves `/agent` reachable by anyone on the internet.

### Agent throttles status events before sending

`hc events --json` may emit many lines while Claude is printing. The agent coalesces per terminal and sends a `status` message only when `status`, `where`, or `state` changes, at most once per terminal per second. It also sends a full `snapshot` from `hc ls --json` on connect and every 60 seconds. This keeps dashboard updates readable and keeps incoming WebSocket messages (billed 20:1) low. The bound is estimated, not measured: 28 terminals across both hosts × at most 1 message/s would be the worst case, and typical traffic is a few changes per minute. No usage check is scheduled because the owner's Workers Paid plan makes this volume immaterial to cost; the Cloudflare dashboard's request count would confirm or refute the estimate if needed.

### Node 26 with native TypeScript for the agent, no runtime dependencies

The agent runs with `node` directly on `.ts` files (Node 26 type stripping) and uses the built-in global `WebSocket` and `child_process.execFile`. Alternative: Bun, also installed, but launchd plus Node keeps one well-known runtime. No npm dependencies for the agent means nothing to supply-chain-audit on the host.

### Workers Paid plan as the cost baseline

The owner's Cloudflare account is already on the Workers Paid plan, so the design does not size itself to Free-plan request or duration limits and schedules no post-launch usage check. Hibernation and status throttling are kept because they still minimise billed usage and keep the dashboard calm. Alternative: keep the design and a usage check bound to Free-plan limits, dropped at the owner's request on 2026-12-03.

### Repository layout

- `worker/`: wrangler project (`wrangler.jsonc`, `src/index.ts` Worker entry, `src/hub.ts` Durable Object, `src/access.ts` JWT verification, `public/index.html` dashboard served as static assets).
- `agent/`: `src/main.ts` connection loop, `src/hc.ts` hc command wrapper, `src/allowlist.ts` validation, `launchd/com.myagent.claude-session-remote.plist.template`. The same agent code is installed on every host computer; only its config file differs.
- `shared/protocol.ts`: message type definitions imported by worker, agent, and dashboard script.

### Agent-side screen diff with watch leases

Measured on the MacBook (2026-12-03): `hc read --lines 160` takes about 2 seconds the first time per terminal and 5–8 ms afterwards, returning 3–15 KB; the page refreshed only on select, 0.6 s after input, and on status change, so a working session looked frozen. The page now asks the agent to `watch` the open session. The agent reads the visible screen every 500 ms per lease and sends only the lines that changed, with a per-lease `seq`, through the hub to that one browser. Leases expire after 30 s unless the page renews them every 10 s, so a closed tab or lost socket needs no cleanup message; at most 4 leases bound the polling cost. This extends the allowlist of "Six-action allowlist enforced in the host agent" with `watch` and `unwatch`, which use only `hc read`. Alternative: stream `hc attach --observe` output to xterm.js in the page, rejected because it adds a ~300 KB dependency, relays every redraw (a 2-second sample carried 6.5 KB with 303 escape sequences), and a 200-column terminal cannot be resized for a phone in observe mode.

## Implementation Contract

**Behavior**

- Opening the Worker URL in a browser prompts for Cloudflare Access login (owner email only), then shows the dashboard.
- The dashboard lists `claude-code` terminals grouped by host id (the id the hub stamped on the agent's frames), labelled by `where`, else `name`, else the last path segment of `cwd`, with `status` shown. Terminals whose status is in the needs-input set appear in a "Needs input" group on top, showing their host, label and `statusMsg` when present (for example `approve Bash: mkdir -p sub2`). The needs-input set is a single constant, `NEEDS_INPUT_STATUSES`, defined in `shared/protocol.ts`; task 1.1 measured it as `["blocked"]`.
- Selecting a terminal shows the latest `hc read` text and offers: allowlisted key buttons, a prompt box, and an Interrupt button.
- When a host's agent is offline the page marks that host's group "offline" and disables input controls for its terminals; its last stored snapshot remains visible, marked stale. Other hosts are unaffected.

**Wire protocol (JSON text frames, defined in `shared/protocol.ts`)**

- Browser → hub: `{ "type": "cmd", "id": string, "host": string, "action": "list" | "read" | "send" | "key" | "interrupt", "target"?: string, "text"?: string, "key"?: string }`
- Hub → agent: the same `cmd` object, sent only to the agent socket of `host`, with `"origin": <browser connection id>` added.
- Agent → hub: `{ "type": "result", "id", "origin", "ok": true, "data": ... }` or `{ "type": "result", "id", "origin", "ok": false, "error": <code> }`; `{ "type": "snapshot", "terminals": Terminal[], "at": epoch ms }`; `{ "type": "status", "terminal": Terminal, "at": epoch ms }`.
- Hub → browser: `result` only to the socket whose connection id equals `origin`; `snapshot` and `status` broadcast to all `ui` sockets with `"host": <host id>` set by the hub (any `host` value the agent sent is overwritten); `{ "type": "agent", "host": string, "online": boolean }` broadcast on each agent connect/disconnect, and sent to each newly connected browser for every host that has a stored snapshot or a connected agent.
- `Terminal` = `{ address, agent, cwd, state, status, turn, where?, name?, statusKind?, statusMsg? }`. `address`, `agent`, `cwd`, `state`, `status`, `turn`, `where`, `name` are copied from `hc ls --json` (`where` and `name` are absent for some terminals); `statusKind` and `statusMsg` are copied from the `status` object of `hc events --json` or `hc get --json` when present. Unknown extra fields are dropped. Only local terminals (address without `/`) are sent.

**Allowlist rules (host agent)**

- `target` must match `^t[0-9a-z]+$` (a local address) and resolve in a fresh `hc ls --json` to a terminal with `agent == "claude-code"` and `state == "live"`; otherwise error `target_not_allowed`.
- `key` must be one of `1`–`9`, `enter`, `esc`, `up`, `down`, `tab`; otherwise `key_not_allowed`.
- `text` (for `send`) must be 1–4000 characters with no control characters other than `\n` and `\t`; otherwise `text_not_allowed`.
- Any other `action` → `action_not_allowed`. The agent never invokes `hc` subcommands other than `ls`, `events`, `read`, `send`, `keys`, `interrupt`.
- `read` runs `hc read <t> --lines 160` and returns at most the last 200 lines and 64 KiB of its output.
- Each `hc` invocation has a 10-second timeout; timeout or non-zero exit → `hc_failed` with stderr truncated to 500 characters.

**Hub failure modes**

- `cmd` whose `host` has no connected agent → immediate `result` with `ok: false, error: "agent_offline"`.
- A second agent connection for the same host replaces the first; the old socket is closed with code 4000 reason `replaced`. Agents of different hosts coexist.
- Missing or invalid Access JWT → HTTP 403; `/agent` without a bearer token matching an `AGENT_TOKENS` entry → HTTP 401; non-WebSocket request to `/ws` or `/agent` → HTTP 426.
- Malformed JSON or unknown `type` from any socket → the frame is dropped and the socket stays open.

**Agent failure modes**

- WebSocket closed or connect failed → reconnect with exponential backoff from 1 s doubling to 30 s, with ±20% jitter; backoff resets after a connection stays open 60 s.
- `hc events` process exits → restart it after 2 s and send a fresh snapshot.
- `hc` binary missing → agent logs the error and exits non-zero so launchd's KeepAlive restarts it with throttling.

**Acceptance criteria**

- Worker tests (vitest with `@cloudflare/vitest-pool-workers`) cover: 403 without JWT, 401 for `/agent` without a matching bearer token, host id taken from the matched token, `agent_offline` per host, command routing by `host`, result routing by `origin`, same-host replacement close code 4000 while another host stays connected.
- Agent tests (`node --test`) cover every allowlist rule above, using a fake `hc` runner that records argv and returns fixture JSON captured from real `hc ls --json` output.
- Manual end-to-end check: from a phone outside the home network, open the URL, see both the `macbook` and `macmini` groups, send a prompt to a test session, and answer its approval prompt with a key button; put the MacBook to sleep and confirm only its group goes offline.

**Scope boundaries**

- In scope: Worker, hub Durable Object, Access setup instructions, dashboard page, host agent installed on both computers, launchd plist, tests above.
- Out of scope: everything listed under Non-Goals; custom domain purchase; CI/CD.

## Risks / Trade-offs

- [Anyone who passes Access can prompt Claude, which can run commands] → Access restricted to the owner email; Claude's own permission prompts still apply; the agent refuses shell terminals. Sessions the owner runs in bypassPermissions mode remain fully drivable by prompt. This is documented in the setup README.
- [hc is young (0.1.x); its JSON shape or CLI flags may change] → Parse only the listed fields, tolerate unknown ones, keep fixture-based tests, and log a parse warning instead of crashing.
- [A host computer asleep or offline] → Only that host's group goes offline, because each computer runs its own agent; the dashboard marks it offline instead of offering stale controls.
- [Status for "waiting for approval" is not yet observed] → Task 1.1 measures it before the dashboard logic depends on it; until then the needs-input set holds only the verified value.
- [Unexpected Workers usage charges] → The owner's Workers Paid plan bills overage instead of failing; status throttling and WebSocket Hibernation keep request and duration usage low.
- [Pressing a digit key answers a dangerous approval] → Intended; the screen text is shown next to the buttons so the owner sees what is being approved.

## Migration Plan

1. Deploy the Worker with `wrangler deploy` (DO migration declares `new_sqlite_classes: ["Hub"]`); set secrets `AGENT_TOKEN`, and vars `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`.
2. Create the Access application for the Worker hostname with an owner-email policy and a service-token policy; create the service token.
3. Install the agent on each host computer: write its config file (with that host's token), load the launchd plist.
4. Rollback: `launchctl bootout` the plist (agent stops, nothing on the computer listens) and delete the Worker; Remote Control keeps working throughout.

## Open Questions

- Resolved (task 1.1, 2026-12-03, hc 0.1.22): while Claude Code waits for an approval or has a dialog open, `hc ls --json` reports `status: "blocked"`. `hc get --json` and `hc events --json` report `status` as an object, e.g. `{ "app": "claude-code", "kind": "permission", "msg": "approve Bash: mkdir -p sub2", "state": "blocked" }`, or `{ ..., "msg": "dialog open", "state": "blocked" }` for menus. A finished turn reports `done` with `msg` summarising the turn. `NEEDS_INPUT_STATUSES` is therefore `["blocked"]`. `hc events --json` emits JSON-RPC lines (`params.type` is `status`, `turn`, `foreground`, …; `params.terminal` is the address); its first line is a full snapshot `{ seq, terminals: [...] }`, and `status` events do not carry `where`. Fixtures: `agent/test/fixtures/hc-ls-waiting.json`, `agent/test/fixtures/hc-events-waiting.jsonl` (other projects' paths replaced by placeholders).
- Resolved (task 1.2): digit keys are named `1`–`9`; `1` approved a Bash permission prompt and `2` answered a numbered menu. `enter`, `esc`, `up`, `down`, `tab` work. `hc send`, `hc keys`, `hc read` and `hc interrupt` work on `macmini/…` addresses. `hc send` refuses to type while the target is `blocked` unless `--force` is given; the agent never passes `--force`. When `hc send` runs inside a herdr-core terminal (`HC_TERMINAL_ID` set) it wraps the text as `<hc from="tN">…</hc>`; run without those variables (as under launchd) the text arrives unwrapped. The key allowlist stays unchanged.
- Resolved (task 1.3): `hc read` prints plain text with no ANSI escape codes (0 ESC bytes across three sessions); by default it returns only the visible screen (about 40 lines, 3.4–4.9 KB measured), and `--lines N` adds N history lines above the screen. The dashboard needs no ANSI stripping; the agent requests `--lines 160` and trims to the 200-line / 64 KiB bound. Sample: `agent/test/fixtures/hc-read-sample.txt`.
- Resolved (task 1.4, 2026-12-03): this MacBook's `pmset` shows `sleep 1`, the macmini's shows `sleep 0`, and the macmini's `hc machine ls` returns no machines, so it cannot see this MacBook's terminals. The owner chose one agent on each computer; see decision "One host agent per computer, reporting only local terminals".
- Whether the Worker uses its `workers.dev` hostname or a custom domain on the owner's Cloudflare zone. Default is `workers.dev` with Access enabled for it; the owner may choose otherwise at deploy time.
