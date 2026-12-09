## Why

The dashboard only tells the owner that a session is waiting while the page is open, so a session blocked on an approval can sit idle for a long time while the phone is in a pocket. On iPhone, Web Push works only for a page added to the home screen, so the dashboard must also become an installable PWA.

## What Changes

- The dashboard becomes installable: a web app manifest (linked with credentials so Cloudflare Access does not reject it), home-screen icons, and a service worker that handles only `push` and `notificationclick` (no fetch handler, no offline cache).
- A notification toggle in the dashboard header subscribes the device to Web Push and sends the subscription to the hub over the existing `/ws` socket; the hub stores subscriptions in Durable Object storage.
- When a `status` frame moves a terminal into `blocked` and it is still `blocked` 30 seconds later, the hub sends one Web Push (VAPID-signed, aes128gcm-encrypted, built with WebCrypto in the Worker) to every stored subscription. The notification shows only the session label and host, never `statusMsg` or screen text.
- Tapping the notification opens the dashboard with that session selected.
- A "send test notification" action lets the owner check delivery on a device.
- New configuration: `VAPID_PUBLIC_KEY` and `VAPID_SUBJECT` vars and a `VAPID_PRIVATE_KEY` secret; with any of them missing, push stays disabled and the dashboard hides the toggle.

## Capabilities

### New Capabilities

- `push-notifications`: subscription over `/ws`, blocked-for-30-seconds trigger in the hub, Web Push delivery and subscription cleanup, notification content, and opening the session from a notification.

### Modified Capabilities

- `session-dashboard`: the dashboard is installable as a home-screen app (manifest, icons, service worker registration).

## Impact

- Affected specs: new `push-notifications`; modified `session-dashboard`.
- Affected code:
  - New: worker/src/webpush.ts, worker/public/manifest.webmanifest, worker/public/sw.js (build output, gitignored), worker/public/icons/ (PNG icons), worker/scripts/make-icons.mjs, worker/src/dashboard/push.ts, worker/src/dashboard/notify.ts, worker/src/dashboard/sw.ts, worker/test/webpush.test.ts, worker/test/push.test.ts, worker/test/push-disabled.test.ts, worker/test/push-sw.test.ts, worker/test/vapid-keys.ts, worker/test/env.d.ts
  - Modified: worker/src/hub.ts, worker/src/index.ts, worker/src/dashboard/main.ts, worker/public/index.html, worker/public/style.css, shared/protocol.ts, worker/wrangler.example.jsonc, worker/vitest.config.ts, worker/package.json, worker/tsconfig.json, worker/tsconfig.dashboard.json, worker/test/auth.test.ts, worker/test/helpers.ts, demo/check.mjs, demo/run.sh, .gitignore, docs/setup.md, README.md
- Systems: the Worker makes outbound HTTPS requests to Apple and Google push services; no new runtime dependency.
