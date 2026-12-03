## Context

The dashboard shows the open session as plain text. The agent's `ScreenWatcher` polls `hc read <target>` every 500 ms per watch lease and sends changed lines in `screen` frames; the page composes them under the last `read` history in a `<pre>`. `hc read` strips every escape sequence (measured: 0 ESC bytes in `hc read t2`), so colour, attributes, cursor and full-screen layout are lost, and there is no path for mouse input: `hc keys` accepts named keys only, and the agent's allowlist deliberately refuses control characters so that a compromised Worker or page cannot inject arbitrary input.

herdr-core 0.1.22 exposes `terminal.attach` through `hc connect` (JSON-RPC; `hello` reports features `framed`, `attach`, `resize_notifications`, `automatic_input`). `hc attach --observe t2` measured output carries SGR colour (`ESC[1m ESC[38;5;6m`), cursor moves, alternate-screen toggles and mouse-mode toggles (`?1000`, `?1006`). `hc get --json t2` reports the terminal's size (`"cols":154,"rows":41`). The attach method takes `cols`, `rows`, `observe`, `history`, `display`, `resumed` and `resize_notifications`. The byte layout of framed mode (frame kinds DATA, RESIZE, FOCUS, FACTS, CREDIT, CLOSE, AUTOMATIC_INPUT = 6) is not documented in `hc schema`; it has to be established by experiment.

## Goals / Non-Goals

**Goals:**

- The session screen in the dashboard looks like the terminal on the computer: colours, attributes, cursor, full-screen programs and box drawing.
- The owner can click and scroll inside programs that enable mouse reporting.
- Watching from the phone never changes the size or behaviour of the terminal on the computer.
- The agent's guarantee that only agent-built input reaches a terminal is kept.

**Non-Goals:**

- Typing through the emulator. Keyboard input stays on the key buttons and prompt box; xterm.js keyboard input is disabled.
- Mouse drag and motion reporting (modes 1002/1003 motion events), mode 9 (X10 press-only), and the 1005/1015 encodings. Modes 1002 and 1003 only enable press, release and wheel.
- Resizing the terminal to the phone's width.
- Removing the `read` action or `hc read` from the agent; the dashboard just stops calling it.
- Compatibility between an old dashboard and a new agent or vice versa; the three parts deploy together.

## Decisions

### Raw terminal stream rendered by xterm.js

**Supersedes**: claude-session-remote / Agent-side screen diff with watch leases

The agent forwards the `terminal.attach` byte stream and the page renders it with `@xterm/xterm`, bundled by esbuild into `worker/public/app.js`. The earlier decision rejected this for three reasons, each answered here: the dependency size (about 300 KB, estimated from the earlier note; to be confirmed by the bundle size recorded in task 4.1) is accepted for fidelity; redraw volume is bounded by 50 ms batching and the 4-lease cap; and the size problem is solved by rendering at the terminal's own size instead of resizing it (see "Attach at the terminal's own size"). Measured in task 4.1 (`@xterm/xterm` 6.0.0, `npm run build:ui`): `public/app.js` was 29,391 bytes unminified before the change and 462,607 bytes unminified with xterm.js; the build now passes `--minify`, giving 353.6 KB (94,508 bytes gzipped) plus a 5.2 KB `public/app.css` for xterm.js's stylesheet. Alternative: keep the line diff and have the agent parse the stream into styled lines with a headless emulator. Rejected because it rebuilds half an emulator in the agent, still loses cursor and full-screen state, and leaves no route for mouse input.

### Framed hc connect client for terminal.attach

The agent speaks to herdr-core through `hc connect`, sends `hello` with `framed: true`, then `terminal.attach`, and reads and writes frames on the returned channel. This needs no pseudo-terminal and no native dependency, so the agent keeps zero runtime dependencies, and `cols`/`rows` are passed explicitly. Alternative: spawn `hc attach` under `script` to give it a TTY. Rejected as the primary path because the size would come from the pseudo-terminal, which Node cannot set without `node-pty`, and it adds a non-`hc` binary to the agent's process surface. The frame layout is established in task 1.1 and recorded in this design before the client is written.

Measured in task 1.1 (herdr-core 0.1.22, 2026-12-03, by sniffing `hc attach` through `HC_SOCKET` and by a scratch client over `hc connect`):

- After the `hello` line and its one-line reply, every message in both directions is a frame: a 9-byte header `channel: u32 LE`, `kind: u8`, `length: u32 LE`, then `length` payload bytes. Channel 0 carries JSON-RPC requests and replies with kind 0. The `terminal.attach` reply names the stream channel (`"channel": 1` for the first attach on a connection).
- Kinds seen on the stream channel: 0 = DATA (core → client: terminal output; client → core: input bytes, written to the program), 1 = CREDIT (client → core, payload `u32 LE` byte count; `hc attach` sends one per DATA frame it consumes), 2 = CLOSE (core → client, payload JSON such as `{"exit_code":null,"reason":"killed",…}`). 199 KB of output arrived without any CREDIT, so the window is at least that large; the client still returns CREDIT for every DATA frame, as `hc attach` does. Other kinds (RESIZE, FOCUS, FACTS) were not seen and are ignored.
- The first DATA frame is a full repaint generated by the core: it resets every mouse and keyboard mode (`ESC[?1000l` … `ESC[?1006l`), then re-sets the modes in force, then draws the screen. Mode tracking therefore starts correct from the first frame.
- Input written as DATA reaches the program (`echo hi-from-spike\r` ran in a test shell). Closing the client sends nothing to the program; `hc attach` itself, when killed under `script`, sends Ctrl-D (0x04) and ended the test shell, which is another reason not to wrap `hc attach`.
- Fixture: `agent/test/fixtures/hc-attach-framed.bin` holds the core → client frames of one attach: the attach reply on channel 0, the first paint, echo and output that sets `ESC[?1000h ESC[?1006h`, and the CLOSE frame after `hc kill`.

### Attach at the terminal's own size

Each lease attaches with `observe: false` and the `cols`/`rows` from `hc get`, so attaching does not resize the terminal. `observe: false` is required because mouse input is written to the attach channel. Whether a non-observing viewer at the same size disturbs the desktop viewer (redraw, focus, taking over the active size) is unverified; task 1.1 measures it. If it does, the fallback is `observe: true` for display and no mouse support, which changes the specs and requires `/spectra-ingest` before continuing.

Measured in task 1.1 (herdr-core 0.1.22):

- A non-observing attach resizes the terminal to the viewer's `cols`/`rows`; the last viewer to attach wins (test shell: 200×120 → 90×25 → 70×20 as two clients attached). An attach at the size `hc get` reports changes nothing: on `t2`, a zsh terminal open in the Herdr desktop app at 154×41, a 2-second non-observing attach at 154×41 produced no `size` event and `hc get` reported 154×41 before and after. Whether the desktop view redraws or flickers was not observable from the agent and is checked by eye in task 6.1.
- The attach reply says `"resize_notifications": false` for a local connection, and a second viewer's resize sent no frame to the first. Size changes do appear on `hc events` as `{"method":"event","params":{"type":"size","terminal":"t5b","data":{"cols":120,"rows":40}}}`. The agent already follows `hc events`, so the watcher takes size changes from those events, not from the stream. This changes the wording of "Screen watch streams the terminal" (see the spec delta).
- Risk: if the desktop resizes the terminal between the agent's `hc get` and its attach, the attach would set the older size; the window is one `hc get` round trip and the next desktop resize corrects it.

### One attach stream per watch lease

Leases keep their existing rules (30 s, renewed every 10 s, at most 4, keyed by origin and target). Each lease owns one stream, so each new watcher gets its own first paint and `reset` frame without the agent replaying state. At most 4 streams exist at once. Alternative: share one stream per target and keep a headless emulator to serialise state for late joiners. Rejected as unneeded: one owner, rarely more than one tab.

### term frame with base64 data, batched every 50 ms

`term` frames are JSON text like every other frame, with `data` as base64. The agent buffers stream output per lease and flushes at most every 50 ms, splitting so that no frame carries more than 32 KiB of decoded data (about 43 KiB of base64, well under the Workers WebSocket message limit of 1 MiB). 50 ms and 32 KiB are estimates chosen to keep the page responsive while coalescing redraw bursts; the earlier sample of 6.5 KB per 2 s of Claude Code redraw suggests typical frames are far smaller. Measured in task 6.1 on a working Claude Code session over 60 s: 474 frames after the reset frame (about 7.9 per second), 171,437 bytes (about 2.9 KB/s), median 117 bytes, 95th percentile 1,815 bytes, largest 19,687 bytes; only the reset frame (first paint plus 160 lines of history at 200 columns) reached the 32 KiB cap and was split. The estimates hold. Alternative: binary WebSocket frames. Rejected because the hub, its hibernation handlers and `parseFrame` are text-only today.

### Agent-built mouse sequences from structured events

The page sends `{ kind, button, col, row }`; the agent tracks DEC private modes 1000/1002/1003/1006 per lease by scanning the stream it forwards (`ESC [ ? Pm h` / `l`, including multi-parameter forms and sequences split across chunks), validates the event against the mode and the lease's size, and encodes the sequence itself (SGR when 1006 is set, X10 otherwise). The page never sends bytes. Alternative: forward xterm.js `onBinary`/`onData` mouse reports. Rejected because it would let any page-supplied bytes reach the terminal, undoing the control-character rule in "Key and text limits". The page uses xterm.js's own mouse-mode state only to decide whether to send or to scroll locally; the agent's tracking is the one that is enforced.

## Implementation Contract

**Behavior**

- Opening a session shows its screen in colour as soon as the first `term` frame arrives, with the last 160 lines of history available by scrolling inside the screen.
- When the computer's terminal is resized, the page's screen follows within one frame.
- In a program with mouse reporting on, clicking or tapping a cell clicks it in the program; the wheel or a vertical swipe scrolls the program. With mouse reporting off, the wheel and swipes scroll the page's scrollback and nothing is sent.
- Watching never changes the terminal's size on the computer.

**Interfaces and data shapes**

- `shared/protocol.ts`: `ACTIONS` gains `"mouse"`; `ErrorCode` gains `"mouse_not_allowed"`; `CmdFrame` gains `mouse?: { kind: "press" | "release" | "wheel-up" | "wheel-down"; button: "left" | "middle" | "right"; col: number; row: number }`; `TermFrame` is `{ type: "term"; origin?: string; host?: string; target: string; seq: number; reset?: true; cols: number; rows: number; data: string }`; `Frame` includes `TermFrame`; `ScreenFrame` is removed in the contract stage. `LIMITS` gains `termFlushMs: 50` and `termMaxBytes: 32 * 1024`; `screenPollMs` is removed with `ScreenWatcher`.
- Agent attach module: an `Attacher` port `attach(target, { cols, rows, history }) -> AttachStream` where `AttachStream` emits output bytes and close (size changes come from `hc events` `size` events), and offers `write(bytes)` and `close()`. The framed `hc connect` implementation is one adapter; tests use a fake. `HC_SUBCOMMANDS` gains `connect`.
- Agent mouse module: a mode tracker fed with every output chunk of a lease, and `encodeMouse(event, modes, size) -> bytes | null` (null means refuse).
- Hub: `cmd` forwarding copies `mouse`; agent `term` frames route like `screen` frames did.
- Page: one xterm.js `Terminal` per open panel with `disableStdin: true` and `scrollback: 1000`, fixed to the frame's `cols`/`rows`, scaled to the panel width (font size reduced down to a minimum, then horizontal scrolling) unless the owner fixes a font size with `A−`/`A+` ("Screen font size control", stored under `csr.screenFont`).

**Failure modes**

- `hc get` or the attach fails when a lease starts: the `watch` result is `hc_failed` with the detail, and no lease is kept.
- The stream closes (terminal finished, herdr-core restarted): the lease ends silently; the page's next 10-second renewal starts a new lease with a `reset` frame, or gets `target_not_allowed`/`hc_failed`, which the page shows.
- A `mouse` command failing any check: `mouse_not_allowed`, nothing written, shown in the panel's error line.
- A missed `seq`: the page re-watches and the next frame resets the screen.

**Acceptance criteria**

- `npm test` in `agent/` passes, including tests for: lease start sends a `reset` frame with the `hc get` size; batching and 32 KiB splitting; size change propagation; lease expiry closes the stream; mode tracking across split chunks; every row of the encoding table in the host-agent spec; each `mouse_not_allowed` condition.
- `npm test` and `npm run typecheck` in `worker/` pass, including hub routing of `term` frames and the `mouse` field, and page-model tests for reset, in-order, gap and resize handling of `term` frames.
- Manual check recorded in tasks: on the phone, an open Claude Code session shows colour; the desktop terminal's size is unchanged (`hc get` before and after); a click lands in a mouse-enabled program.

**Scope**

- In: agent attach and mouse modules, protocol changes, hub forwarding, xterm.js panel, removal of `ScreenWatcher`, the `screen` frame and the page's line-composing code, README update.
- Out: everything listed under Non-Goals.

## Risks / Trade-offs

- [The framed `hc connect` layout is undocumented and could change between herdr-core versions] → task 1.1 records the layout and the herdr-core version in this design; the client checks `hello`'s `generation` and `features` and fails the `watch` with `hc_failed` when `framed` or `attach` is missing.
- [A non-observing attach disturbs the desktop terminal] → measured first in task 1.1; fallback is `observe: true` without mouse, decided through `/spectra-ingest`.
- [Wide terminals are small on a phone] → the screen scales to the panel width with a minimum font size and scrolls horizontally beyond that; resizing the real terminal is out of scope.
- [More bytes through the hub while a panel is open] → 50 ms batching, 4 leases, and frames only while a panel is open and visible.
- [xterm.js adds weight to the dashboard bundle] → accepted; bundle size is recorded in task 4.1.

## Migration Plan

Expand, migrate, contract, with the code building and tests passing at the end of every stage: first add `TermFrame`, the `mouse` field and hub routing for `term` frames beside the existing `screen` path; then switch the agent's `watch` to attach streams and the dashboard to xterm.js; then remove `ScreenWatcher`, the `screen` frame and the page's line composition. Intermediate stages are not deployed. Deploy the agent (launchd restart) and the Worker (`npm run deploy`) together after the last stage. Rollback: redeploy the previous Worker and agent commits together.

## Open Questions

- Framed mode byte layout and whether `observe: false` at the same size disturbs the desktop viewer — answered by task 1.1 before any client code is written.
