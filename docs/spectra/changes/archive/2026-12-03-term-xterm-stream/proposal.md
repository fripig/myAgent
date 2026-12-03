## Why

The dashboard's session screen is plain text: the agent polls `hc read`, which strips every escape sequence, so colours, bold, reverse video, cursor position and full-screen layouts are lost, and the owner cannot click or scroll inside programs that accept the mouse. herdr-core 0.1.22 already offers a raw terminal stream (`terminal.attach` over `hc connect`), so the dashboard can show the real terminal instead of a text approximation.

## What Changes

- **BREAKING** (wire protocol between agent, hub and dashboard): the `screen` frame carrying changed text lines is replaced by a `term` frame carrying raw terminal bytes (base64) plus the terminal's size. Agent, worker and dashboard are deployed together; there is no compatibility mode.
- The host agent opens one `terminal.attach` stream per watch lease through `hc connect`, at the terminal's current size taken from `hc get`, so attaching never resizes the terminal on the computer. It forwards the stream's first paint and live bytes, and size changes, as `term` frames.
- The dashboard renders the session screen with xterm.js (bundled into `worker/public/app.js`) at the terminal's own column and row count, scaled to fit the panel width, with xterm.js scrollback for history. xterm.js keyboard input is disabled; typing still goes through the existing key buttons and prompt box.
- New `mouse` action: the dashboard sends structured mouse events (`press`, `release`, `wheel-up`, `wheel-down`, with button and cell position). The agent validates them, tracks the mouse mode the program enabled from the stream, encodes the escape sequence itself, and writes it to the attach stream. Raw bytes from the browser are never written to a terminal.
- The dashboard no longer re-reads the screen after each input action, because the live stream shows the result.
- The `screen`-frame line diff (`ScreenWatcher` polling `hc read` every 500 ms) is removed once the dashboard uses the stream.

## Non-Goals

Recorded in design.md (Goals / Non-Goals).

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `host-agent`: screen watch streams raw terminal bytes from `terminal.attach` instead of changed lines; the action allowlist gains `mouse` and the `hc` subcommand allowlist gains `connect`; new requirement for mouse input validation and encoding.
- `relay-hub`: command routing forwards the `mouse` field of `cmd` frames and routes `term` frames (instead of `screen` frames) to the watching browser only, unstored.
- `session-dashboard`: the live screen is a terminal emulator fed by `term` frames; mouse input on the screen; input actions no longer trigger a re-read.

## Impact

- Affected specs: `host-agent`, `relay-hub`, `session-dashboard`
- Affected code: shared/protocol.ts, agent/src/hc.ts, agent/src/watch.ts, agent/src/allowlist.ts, agent/src/agent.ts, worker/src/hub.ts, worker/src/dashboard/main.ts, worker/src/dashboard/model.ts, worker/public/index.html, worker/public/style.css, worker/package.json, README.md
- New files: agent/src/attach.ts (framed `hc connect` client and attach stream), agent/src/mouse.ts (mouse-mode tracking and encoding)
- Tests: agent/test/watch.test.ts, agent/test/allowlist.test.ts, agent/test/connection.test.ts, worker/test/screen.test.ts, worker/test/feedback.test.ts, worker/test/hub.test.ts, agent/test/hc.test.ts, new agent/test/mouse.test.ts and agent/test/attach.test.ts
- Dependencies: `@xterm/xterm` added to the worker as a bundled devDependency (the agent keeps zero runtime dependencies)
- Bandwidth: a raw stream sends more bytes than the line diff while a session panel is open; the agent batches output and caps frame size (see design.md)
