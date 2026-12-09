## Context

The dashboard is a static page served by the Worker behind Cloudflare Access (`worker/src/index.ts` checks the Access JWT on every path, including assets). Browsers talk to the Hub Durable Object over `/ws`; host agents send `snapshot` frames (on connect and every 60 seconds) and `status` frames (on change). The Hub stores the latest snapshot per host under `snap:<host>` and patches it on every `status` frame, so at the moment a `status` frame arrives it holds both the previous and the new status of that terminal. Nothing today reaches the owner when no page is open.

On iOS, Web Push is available only to a page added to the home screen (iOS 16.4 or later), so installability is a prerequisite for push on the owner's phone.

## Goals / Non-Goals

**Goals:**

- Installable dashboard on iOS and Android/desktop Chrome.
- One push notification per blocked episode, sent only when a terminal stays `blocked` for 30 seconds.
- Notification tap opens the dashboard with that session selected.
- No new runtime dependency; push fails closed when VAPID configuration is missing.

**Non-Goals:**

- Offline support or asset caching in the service worker (the page is useless without the hub, and a cache risks stale `app.js` after deploy).
- Notifications for `done`, `idle`, or agent offline events (owner chose "needs input only").
- Per-device or per-session notification preferences, quiet hours, or a configurable delay.
- Showing `statusMsg` or screen text in notifications.
- Native app wrappers.

## Decisions

### Hub triggers push from blocked transitions

The Hub, not the host agent, decides when to notify: it already holds the previous status in the stored snapshot when a `status` frame arrives, and only the Worker needs the VAPID private key. A `status` frame whose terminal is `blocked` while the stored record for that address was not `blocked` (or absent) schedules a pending push. `snapshot` frames never schedule a push, so an agent reconnect or a periodic snapshot cannot cause a duplicate; they only cancel pending pushes for terminals that are no longer `blocked` or no longer listed.

Alternative considered: agents send push themselves — rejected because every host would need the private key and the subscription list.

### Delayed push with a Durable Object alarm

A pending push is stored as `pending:<host>\u0000<address>` with its due time: the hub's own receive time plus `LIMITS.pushDelayMs` (30000 ms). The frame's `at` comes from the host computer's clock, so using it would let a skewed clock fire the push early or late (review finding, owner decision 2026-12-10). The Hub sets its alarm to the earliest due time. When the alarm fires it re-reads the stored snapshot: a terminal still `blocked` gets a push; anything else is dropped silently. A non-`blocked` `status` frame for the same terminal deletes the pending entry. 30 seconds is an estimate of how long the owner takes to answer when already at the desk; the owner can judge it after a week of use, and changing it is a one-constant edit.

Alternative considered: suppress in the service worker when a dashboard window is focused — rejected because Safari revokes subscriptions that receive pushes without showing a notification.

### Web Push built on WebCrypto

`worker/src/webpush.ts` implements VAPID (RFC 8292, ES256 JWT with `aud` = push endpoint origin, `exp` 12 hours ahead, `sub` = `VAPID_SUBJECT`) and payload encryption (RFC 8291, aes128gcm, single record) with `crypto.subtle`. The project has no runtime dependencies in the Worker, and the needed code is small; the RFC 8291 Appendix A test vector verifies the encryption, with salt and ephemeral key injectable for the test.

Alternative considered: a Web Push npm package — rejected to keep the Worker dependency-free and avoid Node-only crypto.

### Subscriptions over the existing socket

The browser sends `push-subscribe` / `push-unsubscribe` / `push-test` frames over `/ws`, which already enforces Access identity and same-origin `Origin`. No new HTTP route is added, so there is no new CSRF surface. The Hub announces push availability with a `push-config` frame in its greeting, only when all three VAPID values are set.

### Notification content excludes statusMsg

The payload is `{ "host", "address", "label" }`; the service worker shows title = label and body = `<host> · 需要輸入`, with `tag` = `<host>/<address>` so a repeat replaces the earlier notification. `statusMsg` can contain a command (for example `approve Bash: git push`) and the notification appears on the lock screen.

### Install via manifest with credentials and a fetch-less service worker

`index.html` links `/manifest.webmanifest` with `crossorigin="use-credentials"`, because browsers fetch manifests without cookies by default and the Worker would answer 403. The service worker `/sw.js` has no `fetch` listener, so every request goes to the network through Access exactly as today.

## Implementation Contract

**Behavior**

- With VAPID configured, the dashboard header shows a notification control. Its states: "通知：未支援" (no `PushManager`; on iOS Safari the text tells the owner to add the page to the home screen first), "開啟通知", and "通知已開啟" with a "測試" button and a way to turn it off.
- Turning it on requests notification permission, subscribes with the hub's public key, and sends the subscription; the control changes to on only after the hub's `push-state` reply with `subscribed: true`.
- When a terminal enters `blocked` and is still `blocked` 30 seconds later, every subscribed device shows one notification titled with the session label.
- A subscription the browser holds under a different VAPID key (after a key change) is replaced automatically: unsubscribed, `push-unsubscribe` sent, and subscribed again with the current key.
- Tapping it focuses an open dashboard window and selects the session, or opens `/?host=<host>&address=<address>` which selects it once its row is listed.

**Interface / data shapes** (in `shared/protocol.ts`)

- Browser → hub: `{ "type": "push-subscribe", "subscription": { "endpoint": string, "keys": { "p256dh": string, "auth": string } } }`, `{ "type": "push-unsubscribe", "endpoint": string }`, `{ "type": "push-test", "endpoint": string }`.
- Hub → browser: `{ "type": "push-config", "publicKey": string }` (greeting only), `{ "type": "push-state", "endpoint": string, "subscribed": boolean, "error"?: "invalid_subscription" | "subscription_limit" | "push_failed" }`.
- Push payload (encrypted): `{ "host": string, "address": string, "label": string }`; `label` is `terminalLabel(terminal)`.
- Storage: `sub:<endpoint>` → `{ endpoint, p256dh, auth, createdAt }`; `pending:<host>\u0000<address>` → `{ host, address, due }`.
- Config: vars `VAPID_PUBLIC_KEY` (base64url uncompressed P-256 point), `VAPID_SUBJECT` (`mailto:` or `https:` URL); secret `VAPID_PRIVATE_KEY` (base64url 32-byte scalar).
- Limits: `LIMITS.pushDelayMs = 30_000`, `LIMITS.maxPushSubscriptions = 20`, `LIMITS.pushEndpointMaxChars = 1024`, `LIMITS.pushTtlSeconds = 3600`.

**Failure modes**

- Any VAPID value missing: no `push-config` frame, push frames from browsers are ignored, no alarm sends anything.
- Invalid subscription (endpoint not `https:`, longer than the limit, `p256dh` not 65 bytes, `auth` not 16 bytes): `push-state` with `subscribed: false, error: "invalid_subscription"`, nothing stored.
- 20 subscriptions stored and a new endpoint arrives: `error: "subscription_limit"`.
- Push service answers 404 or 410: that subscription is deleted. Other non-2xx or network errors: logged with the status code, subscription kept, no retry.
- Encryption or VAPID signing fails (malformed key): handled like a network error, logged as `config error`; other subscriptions and other pending pushes still go out, and the alarm does not throw.
- `push-test` delivery failure: `push-state` with `subscribed: true, error: "push_failed"`.

**Acceptance criteria**

- `worker/test/webpush.test.ts` reproduces the RFC 8291 Appendix A ciphertext and verifies a VAPID JWT signature with the public key.
- `worker/test/push.test.ts` (vitest with the Workers pool) covers subscribe/unsubscribe, the blocked-for-30-seconds trigger, cancellation by a non-blocked `status`, no push from snapshots, 410 cleanup, and the disabled-without-VAPID case, with `fetch` to push services intercepted.
- `npm run typecheck` and `npm test` in `worker/` pass.
- Manual: on an iPhone with the dashboard added to the home screen, "測試" shows a notification, and a real `blocked` session produces one notification after about 30 seconds; tapping it opens that session.

**Scope**

- In scope: manifest, icons, service worker, header control, hub frames, alarm, Web Push sender, setup docs for VAPID keys.
- Out of scope: host agent changes, offline cache, notification preferences, `done` notifications.

## Risks / Trade-offs

- [Access session expired when opening the home-screen app on iOS] → Access login runs inside the standalone window; verify on a device during the manual check and document the behaviour in `docs/setup.md`.
- [Push services reject a VAPID JWT (wrong `sub`, clock skew)] → `push-test` surfaces `push_failed`, and the Worker logs the push service's status code.
- [A blocked episode shorter than 30 seconds that repeats often produces no notification] → accepted: such episodes are answered at the desk by design.
- [Alarm fires while the agent is offline and the stored snapshot still says `blocked`] → a push is sent; accepted, since the session did wait.
- [Endpoint values are fetched by the Worker] → only Access-authenticated owners can submit them, and only `https:` endpoints are accepted.

## Migration Plan

1. Generate a VAPID key pair (documented command in `docs/setup.md`), set `VAPID_PUBLIC_KEY` and `VAPID_SUBJECT` in `wrangler.jsonc` and `VAPID_PRIVATE_KEY` with `wrangler secret put`.
2. Deploy. Without step 1 the Worker behaves exactly as before: no notification control, no pushes.
3. Rollback: redeploy the previous version; stored `sub:` and `pending:` keys are ignored by the old code.
