## Why

The dashboard installed on a phone's home screen opens as a standalone window with no browser toolbar, so there is no way to reload the page. When the page looks stale (for example a host shown offline after a deploy) the owner has to close and reopen the app.

## What Changes

- In the installed app (standalone display mode), the header shows a `↻` button labelled 重新載入 beside the connection status; pressing it reloads the page.
- In an ordinary browser tab the button is not shown, since the browser already has a reload control.

## Non-Goals

- No pull-to-refresh gesture.
- No change to the connection status, the per-session ↻ (which re-sends `watch`), the service worker or the manifest.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `session-dashboard`: adds a reload button shown only in the installed app.

## Impact

- Affected specs: session-dashboard
- Affected code: worker/src/dashboard/model.ts (standalone detection), worker/src/dashboard/main.ts (button wiring), worker/public/index.html, worker/public/style.css, worker/test (unit test), demo/check.mjs (standalone and browser checks)
