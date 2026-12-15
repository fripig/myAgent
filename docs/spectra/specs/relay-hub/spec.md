# relay-hub Specification

## Purpose

The relay hub is the Cloudflare Worker and Durable Object that authenticates the owner's browser and each host computer's agent and passes messages between them, so the owner's computers never accept inbound connections.

## Requirements

### Requirement: Browser access requires a valid Cloudflare Access identity

The Worker SHALL reject every request that lacks a `Cf-Access-Jwt-Assertion` JWT that verifies against the configured Access team domain keys and application audience, responding with HTTP 403. For every path other than `/agent` (the dashboard files and `/ws`), the verified JWT SHALL also carry a non-empty string `email` claim, so that only a signed-in person reaches the dashboard; a JWT issued for an Access service token, which has no `email` claim, SHALL be answered with HTTP 403 there. On `/agent` a service-token JWT is accepted. The Access check SHALL be skipped only when the `DEV_SKIP_ACCESS` variable equals `1`. A WebSocket upgrade to `/ws` SHALL additionally carry an `Origin` header equal to the request URL's own origin (scheme, host and port); a different or missing `Origin` SHALL be answered with HTTP 403 without reaching the hub, so that another page in the signed-in browser cannot open the socket with the Access cookie. `/agent` has no `Origin` requirement.

#### Scenario: Request without Access JWT

- **WHEN** a request to `/ws` arrives without a `Cf-Access-Jwt-Assertion` header and `DEV_SKIP_ACCESS` is not `1`
- **THEN** the Worker responds with HTTP 403 and does not reach the hub Durable Object

#### Scenario: Request with valid Access JWT

- **WHEN** a WebSocket upgrade request to `/ws` carries a JWT signed by the configured team domain with the configured audience, and an `Origin` equal to the request URL's origin
- **THEN** the Worker forwards it to the hub, which accepts the socket tagged `ui`

#### Scenario: Dashboard socket from another origin

- **WHEN** a WebSocket upgrade to `https://hub.test/ws` carries a valid JWT with an `email` claim and `Origin` `https://evil.example`, `https://x.hub.test`, `http://hub.test`, `null`, or no `Origin` header
- **THEN** the Worker responds with HTTP 403 and does not reach the hub Durable Object

#### Scenario: Service token cannot open the dashboard

- **WHEN** a request to `/`, `/app.js`, or a WebSocket upgrade to `/ws` carries a valid JWT for the configured audience with `common_name` `abc.access` and no `email` claim
- **THEN** the Worker responds with HTTP 403 and does not reach the hub Durable Object

#### Scenario: Service token still reaches the agent path

- **WHEN** a WebSocket upgrade to `/agent` carries a valid JWT with `common_name` `abc.access` and no `email` claim, and `Authorization: Bearer bbb` where `AGENT_TOKENS` is `{ "macbook": "aaa", "macmini": "bbb" }`
- **THEN** the hub accepts the socket with host id `macmini`

---
### Requirement: Host agent connection requires a per-host bearer token

The Worker SHALL accept a WebSocket upgrade on `/agent` only when, in addition to the Access check, the `Authorization` header is `Bearer <token>` and `<token>` equals, by constant-time comparison, a value in the `AGENT_TOKENS` secret (a JSON object mapping host id to token). The host id of the matched entry SHALL become the connection's host id. Otherwise the Worker SHALL respond with HTTP 401.

#### Scenario: Agent connects with wrong token

- **WHEN** a request to `/agent` carries a valid Access JWT and `Authorization: Bearer wrong`
- **THEN** the Worker responds with HTTP 401

#### Scenario: Host id comes from the token

- **WHEN** `AGENT_TOKENS` is `{ "macbook": "aaa", "macmini": "bbb" }` and an agent connects with `Authorization: Bearer bbb`
- **THEN** the hub tags the socket with host id `macmini`

#### Scenario: Non-WebSocket request to a socket path

- **WHEN** an authenticated plain GET request arrives at `/ws` or `/agent`
- **THEN** the Worker responds with HTTP 426

---
### Requirement: One agent connection per host

The hub SHALL hold at most one agent socket per host id, and agents of different host ids SHALL coexist. When a new agent socket is accepted for a host id that already has one, the hub SHALL close the old socket with code 4000 and reason `replaced`. On each accepted agent socket the hub SHALL broadcast `{ "type": "agent", "host": <host id>, "online": true }` to all browser sockets.

#### Scenario: Same host reconnects while old socket lingers

- **WHEN** an agent socket for `macbook` is connected and a second `macbook` agent connects
- **THEN** the first socket receives close code 4000 with reason `replaced`, and the second socket receives `macbook` commands from then on

#### Scenario: Two hosts at once

- **WHEN** agents for `macbook` and `macmini` connect one after the other
- **THEN** both sockets stay open

---
### Requirement: Command routing and results

The hub SHALL forward each browser `cmd` frame only to the agent socket of the frame's `host`, adding an `origin` field identifying the sending browser socket, passing on the frame's `target`, `text`, `key` and `mouse` fields unchanged, passing on `issue` only when it is a number, passing on `launcher` only when it is a string, and passing on `cwd` only when it is a string, and SHALL deliver each agent `result` frame and each agent `term` frame only to the browser socket whose identifier equals the frame's `origin`, removing `origin` and adding the agent's `host` to `term` frames. Term frames SHALL NOT be stored.

#### Scenario: Command reaches only its host

- **WHEN** agents for `macbook` and `macmini` are connected and a browser sends `{ "type": "cmd", "id": "r1", "host": "macmini", "action": "list" }`
- **THEN** only the `macmini` agent receives the command

#### Scenario: Two browsers, one result

- **WHEN** browser A sends a command and the agent replies with a `result` carrying A's origin
- **THEN** browser A receives the result and browser B does not

#### Scenario: Mouse field is forwarded

- **WHEN** a browser sends `{ "type": "cmd", "id": "m1", "host": "macbook", "action": "mouse", "target": "t4x", "mouse": { "kind": "press", "button": "left", "col": 10, "row": 5 } }`
- **THEN** the `macbook` agent receives the same frame with the same `mouse` object and an added `origin`

#### Scenario: Term frame reaches only its watcher

- **WHEN** browsers A and B are connected and the `macbook` agent sends `{ "type": "term", "origin": <A's id>, "target": "t4x", "seq": 1, "reset": true, "cols": 80, "rows": 24, "data": "G1sxbQ==" }`
- **THEN** browser A receives `{ "type": "term", "host": "macbook", "target": "t4x", "seq": 1, "reset": true, "cols": 80, "rows": 24, "data": "G1sxbQ==" }` and browser B receives nothing

#### Scenario: Issue number forwarded

- **WHEN** a browser sends `{ "type": "cmd", "id": "r2", "host": "macbook", "action": "create", "target": "t4w", "text": "#12 x", "issue": 12 }`
- **THEN** the `macbook` agent receives a frame with `"issue": 12`

#### Scenario: Launcher id forwarded

- **WHEN** a browser sends `{ "type": "cmd", "id": "r3", "host": "macbook", "action": "create", "target": "t4w", "launcher": "codex" }`
- **THEN** the `macbook` agent receives a frame with `"launcher": "codex"`

#### Scenario: Non-string launcher dropped

- **WHEN** a browser sends a `create` with `"launcher": ["codex", "--yolo"]`
- **THEN** the agent receives the frame without a `launcher` field

#### Scenario: Non-numeric issue dropped

- **WHEN** a browser sends a `create` with `"issue": "12; rm -rf ~"`
- **THEN** the agent receives the frame without an `issue` field

#### Scenario: Directory forwarded

- **WHEN** a browser sends `{ "type": "cmd", "id": "r4", "host": "macmini", "action": "create", "cwd": "/Users/x/git/myAgent" }`
- **THEN** the `macmini` agent receives a frame with `"cwd": "/Users/x/git/myAgent"` and no `target`

#### Scenario: Non-string directory dropped

- **WHEN** a browser sends a `create` with `"cwd": ["/Users/x"]`
- **THEN** the agent receives the frame without a `cwd` field


<!-- @trace
source: create-on-any-host
updated: 2026-12-10
code:
  - agent/src/allowlist.ts
  - worker/src/hub.ts
  - agent/src/terminals.ts
  - agent/src/agent.ts
  - demo/check.mjs
  - worker/src/dashboard/model.ts
  - agent/src/main.ts
  - demo/mock-agent.mjs
  - shared/protocol.ts
  - worker/public/style.css
  - worker/src/dashboard/issues.ts
  - worker/public/index.html
  - worker/src/dashboard/main.ts
tests:
  - worker/test/hub.test.ts
  - worker/test/create.test.ts
  - agent/test/allowlist.test.ts
  - agent/test/connection.test.ts
  - worker/test/issues.test.ts
-->

---
### Requirement: Agent offline handling per host

When the `host` of a browser `cmd` has no connected agent socket, the hub SHALL answer immediately with `{ "type": "result", "id": <cmd id>, "ok": false, "error": "agent_offline" }`. When an agent socket closes, the hub SHALL broadcast `{ "type": "agent", "host": <host id>, "online": false }`. On each browser connect, the hub SHALL send one `agent` frame for every host that has a stored snapshot or a connected agent.

#### Scenario: Command to a sleeping host

- **WHEN** only the `macmini` agent is connected and a browser sends `{ "type": "cmd", "id": "r7", "host": "macbook", "action": "read", "target": "t4w" }`
- **THEN** that browser receives `{ "type": "result", "id": "r7", "ok": false, "error": "agent_offline" }` and the `macmini` agent receives nothing

---
### Requirement: Status fan-out and last snapshot per host

The hub SHALL broadcast every agent `snapshot` and `status` frame to all browser sockets with `host` set to the sending socket's host id, overwriting any `host` value the agent supplied, SHALL keep a snapshot's `launchers` when it is an array and its `defaultLauncher` when it is a string, in both the broadcast and the stored copy, SHALL persist the most recent `snapshot` of each host in Durable Object storage, and SHALL send every stored snapshot to each newly connected browser socket.

#### Scenario: Agent cannot spoof another host

- **WHEN** the `macbook` agent sends `{ "type": "snapshot", "host": "macmini", "terminals": [] }`
- **THEN** browsers receive the snapshot with `host` equal to `macbook`

#### Scenario: Page opened after snapshots

- **WHEN** both hosts have sent snapshots and a browser connects afterwards
- **THEN** the browser receives both stored snapshots before any new agent frame arrives

#### Scenario: Launch options replayed

- **WHEN** the `macbook` agent sent a snapshot with `launchers: [{ "id": "claude", "label": "Claude Code" }, { "id": "codex", "label": "Codex" }]` and `defaultLauncher: "codex"`, and a browser connects afterwards
- **THEN** the stored snapshot it receives for `macbook` carries the same `launchers` and `defaultLauncher`

##### Example: stored snapshot replay

- **GIVEN** the `macmini` agent sent `{ "type": "snapshot", "terminals": [{ "address": "t1", "agent": "claude-code", "status": "done" }], "at": 1000 }`
- **WHEN** a browser connects at time 2000
- **THEN** the browser's first snapshot frame is `{ "type": "snapshot", "host": "macmini", "terminals": [{ "address": "t1", "agent": "claude-code", "status": "done" }], "at": 1000 }`

---
### Requirement: Hibernation-compatible sockets

The hub SHALL accept all sockets through the WebSocket Hibernation API, tagging browser sockets `ui` and agent sockets `agent` plus `host:<host id>`, SHALL answer the text frame `ping` with `pong` via an auto-response, and SHALL drop malformed JSON or unknown `type` frames without closing the socket.

#### Scenario: Malformed frame

- **WHEN** a browser socket sends the text `not json`
- **THEN** the frame is ignored and the socket remains open

---
### Requirement: Worker responses forbid framing

Every HTTP response the Worker returns other than a WebSocket upgrade (HTTP 101) SHALL carry the header `Content-Security-Policy: frame-ancestors 'none'` and the header `X-Frame-Options: DENY`, so that no other page can render the dashboard inside a frame and trick the signed-in owner into clicking its controls. This SHALL hold for dashboard files served from the assets binding and for the Worker's own error responses (HTTP 401, 403 and 426). A WebSocket upgrade response (HTTP 101 on `/ws` or `/agent`) SHALL be returned unchanged.

#### Scenario: Dashboard page cannot be framed

- **WHEN** a request to `/` carries a valid Access JWT with an `email` claim
- **THEN** the response carries `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY`

#### Scenario: Dashboard script response carries the same headers

- **WHEN** a request to `/app.js` carries a valid Access JWT with an `email` claim
- **THEN** the response carries `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY`

#### Scenario: Refused request carries the same headers

- **WHEN** a request to `/` arrives without a `Cf-Access-Jwt-Assertion` header and `DEV_SKIP_ACCESS` is not `1`
- **THEN** the Worker responds with HTTP 403 carrying `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY`

#### Scenario: WebSocket upgrade is unaffected

- **WHEN** a WebSocket upgrade to `/ws` carries a valid Access JWT with an `email` claim and an `Origin` equal to the request URL's origin
- **THEN** the Worker responds with HTTP 101 and the hub accepts the socket tagged `ui`

<!-- @trace
source: dashboard-frame-protection
updated: 2026-12-06
code:
  - worker/src/index.ts
tests:
  - worker/test/auth.test.ts
-->

---
### Requirement: Forward the issue scope

For a browser `cmd` frame, the hub SHALL pass on `scope` to the agent only when it is the string `"all"`, and SHALL drop any other `scope` value.

#### Scenario: All scope forwarded

- **WHEN** a browser sends `{ "type": "cmd", "id": "r5", "host": "macbook", "action": "issues", "target": "t4w", "scope": "all" }`
- **THEN** the `macbook` agent receives a frame with `"scope": "all"`

#### Scenario: Other scope dropped

- **WHEN** a browser sends an `issues` frame with `"scope": "--author=x"`
- **THEN** the agent receives the frame without a `scope` field
