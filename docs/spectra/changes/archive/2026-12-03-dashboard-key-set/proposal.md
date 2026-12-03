## Why

In the session panel, the owner answers Claude Code by moving the selection with ↑/↓ and confirming with Enter, so the nine number buttons (1–4 inline, 5–9 behind a toggle) only take space on the phone screen. The owner also needs an End key, which the page cannot send today.

## What Changes

- The session panel's key buttons become exactly ↑, ↓, Tab, Enter, Esc and a new End button; the 1–9 buttons and the "5–9" toggle are removed from the page.
- The shared key allowlist (`ALLOWED_KEYS` in `shared/protocol.ts`) gains `end`, so the host agent accepts `key: "end"` and passes it to `hc keys <target> end` (checked by hand on this MacBook: the terminal received `ESC [ F`).
- The host agent keeps accepting `1` through `9`; only the page stops offering them.
- The feedback line labels the new key `End` (`已送出 End`).
- Both computers' agents are updated to the new allowlist and the Worker is redeployed.

## Non-Goals

- Removing `1`–`9` from the host agent's allowlist: the owner chose to remove only the page buttons.
- Mouse or click input into terminals: herdr-core (`hc` 0.1.22) exposes no mouse input, and prompts may not contain escape sequences.
- Other new keys (Home, Page Up/Down, Ctrl combinations).

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `host-agent`: "Key and text limits" also accepts `end`.
- `session-dashboard`: "Act on a selected session" offers buttons only for ↑, ↓, Tab, Enter, Esc and End; "Every input action shows its outcome" lists the label set with `End` and without `1`–`9`.

## Impact

- Affected specs: host-agent, session-dashboard
- Affected code: shared/protocol.ts, worker/public/index.html, worker/public/style.css, worker/src/dashboard/model.ts, worker/test/feedback.test.ts, agent/test/allowlist.test.ts, README.md
- Deployment: Worker redeploy; agent files copied again to the macmini and both launchd jobs restarted with `launchctl kickstart -k`
