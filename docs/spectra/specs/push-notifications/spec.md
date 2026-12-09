# push-notifications Specification

## Purpose

Push notifications tell the owner, on a phone or desktop with no dashboard page open, that a Claude Code session has been waiting for input for a while, so a blocked session does not sit idle unnoticed. The hub decides when to notify and delivers through standard Web Push.

## Requirements

### Requirement: Push is enabled only with complete VAPID configuration

The hub SHALL treat push as enabled only when `VAPID_PUBLIC_KEY`, `VAPID_SUBJECT`, and the secret `VAPID_PRIVATE_KEY` are all non-empty. When enabled, the hub SHALL send `{ "type": "push-config", "publicKey": <VAPID_PUBLIC_KEY> }` to each newly connected browser socket after the stored snapshots and agent states. When disabled, the hub SHALL NOT send `push-config`, SHALL ignore `push-subscribe`, `push-unsubscribe`, and `push-test` frames without replying, and SHALL NOT send any push.

#### Scenario: Configured hub announces its key

- **WHEN** all three VAPID values are set to non-empty strings and a browser connects to `/ws`
- **THEN** the browser receives one `push-config` frame whose `publicKey` equals `VAPID_PUBLIC_KEY`

#### Scenario: Missing private key disables push

- **WHEN** `VAPID_PRIVATE_KEY` is empty and a browser connects and sends a valid `push-subscribe`
- **THEN** the browser receives no `push-config` and no `push-state` frame, and nothing is stored under `sub:`


<!-- @trace
source: add-pwa-push
updated: 2026-12-10
code:
  - worker/package.json
  - worker/src/hub.ts
  - worker/public/icons/icon-512.png
  - worker/src/index.ts
  - shared/protocol.ts
  - worker/src/dashboard/push.ts
  - worker/vitest.config.ts
  - docs/setup.md
  - worker/scripts/make-icons.mjs
  - worker/tsconfig.dashboard.json
  - worker/src/dashboard/sw.ts
  - README.md
  - worker/public/icons/icon-180.png
  - worker/src/webpush.ts
  - demo/check.mjs
  - worker/public/manifest.webmanifest
  - worker/src/dashboard/main.ts
  - worker/tsconfig.json
  - demo/run.sh
  - worker/public/style.css
  - worker/public/icons/icon-192.png
  - worker/public/index.html
  - worker/src/dashboard/notify.ts
  - worker/wrangler.example.jsonc
tests:
  - worker/test/vapid-keys.ts
  - worker/test/push-disabled.test.ts
  - worker/test/push-sw.test.ts
  - worker/test/webpush.test.ts
  - worker/test/auth.test.ts
  - worker/test/push-badkey.test.ts
  - worker/test/push.test.ts
  - worker/test/env.d.ts
  - worker/test/helpers.ts
-->

---
### Requirement: Subscriptions are managed over the dashboard socket

The hub SHALL accept `{ "type": "push-subscribe", "subscription": { "endpoint", "keys": { "p256dh", "auth" } } }` from a browser socket and store it under `sub:<endpoint>`, replacing any entry with the same endpoint. It SHALL reject a subscription whose endpoint is not an `https:` URL, is longer than `LIMITS.pushEndpointMaxChars` (1024) characters, whose `p256dh` does not decode from base64url to 65 bytes, or whose `auth` does not decode to 16 bytes, replying `push-state` with `subscribed: false` and `error: "invalid_subscription"`. It SHALL reject a new endpoint when `LIMITS.maxPushSubscriptions` (20) subscriptions are already stored, replying `error: "subscription_limit"`. On success it SHALL reply `{ "type": "push-state", "endpoint", "subscribed": true }`. On `{ "type": "push-unsubscribe", "endpoint" }` it SHALL delete that entry and reply `subscribed: false`.

#### Scenario: Subscribe and unsubscribe

- **WHEN** a browser sends a valid `push-subscribe` for `https://web.push.apple.com/abc` and later `push-unsubscribe` for the same endpoint
- **THEN** it receives `push-state` with `subscribed: true` and then `push-state` with `subscribed: false`, and `sub:https://web.push.apple.com/abc` no longer exists

#### Scenario: Invalid subscriptions are refused

- **WHEN** a browser sends `push-subscribe` with an invalid value
- **THEN** it receives `push-state` with `subscribed: false` and `error: "invalid_subscription"`, and nothing is stored

##### Example: invalid inputs

| Field | Value | Reason |
| ----- | ----- | ------ |
| endpoint | `http://push.example/x` | not https |
| endpoint | `https://push.example/` followed by 1010 `a` characters | longer than 1024 |
| p256dh | base64url of 33 bytes | not 65 bytes |
| auth | base64url of 8 bytes | not 16 bytes |

#### Scenario: Subscription limit

- **WHEN** 20 subscriptions are stored and a browser subscribes a 21st endpoint
- **THEN** it receives `push-state` with `subscribed: false` and `error: "subscription_limit"`, and re-subscribing one of the 20 stored endpoints still succeeds


<!-- @trace
source: add-pwa-push
updated: 2026-12-10
code:
  - worker/package.json
  - worker/src/hub.ts
  - worker/public/icons/icon-512.png
  - worker/src/index.ts
  - shared/protocol.ts
  - worker/src/dashboard/push.ts
  - worker/vitest.config.ts
  - docs/setup.md
  - worker/scripts/make-icons.mjs
  - worker/tsconfig.dashboard.json
  - worker/src/dashboard/sw.ts
  - README.md
  - worker/public/icons/icon-180.png
  - worker/src/webpush.ts
  - demo/check.mjs
  - worker/public/manifest.webmanifest
  - worker/src/dashboard/main.ts
  - worker/tsconfig.json
  - demo/run.sh
  - worker/public/style.css
  - worker/public/icons/icon-192.png
  - worker/public/index.html
  - worker/src/dashboard/notify.ts
  - worker/wrangler.example.jsonc
tests:
  - worker/test/vapid-keys.ts
  - worker/test/push-disabled.test.ts
  - worker/test/push-sw.test.ts
  - worker/test/webpush.test.ts
  - worker/test/auth.test.ts
  - worker/test/push-badkey.test.ts
  - worker/test/push.test.ts
  - worker/test/env.d.ts
  - worker/test/helpers.ts
-->

---
### Requirement: Push after a terminal stays blocked

When the hub receives a `status` frame whose terminal `status` is `blocked` and the stored snapshot's record for that host and address is absent or has a status other than `blocked`, the hub SHALL store a pending push for that terminal due at the time the hub received the frame plus `LIMITS.pushDelayMs` (30000 ms), ignoring the frame's `at`, so the host computer's clock does not shift the delay and SHALL set its alarm no later than the earliest due time. A `status` frame with any other status for that terminal SHALL delete its pending push. A `snapshot` frame SHALL NOT create a pending push, and SHALL delete pending pushes for terminals of that host that it lists with a status other than `blocked` or does not list. When the alarm fires, for each pending push whose due time has passed, the hub SHALL send one Web Push to every stored subscription if the stored snapshot still lists that terminal as `blocked`, and SHALL delete the pending push in either case. A terminal that stays `blocked` SHALL produce at most one push per blocked episode.

#### Scenario: Blocked for 30 seconds

- **WHEN** host `macmini` sends a `status` frame moving `t6` from `working` to `blocked` at time T, and nothing else arrives for `t6`
- **THEN** every stored subscription receives exactly one push between T+30 s and the alarm's firing, and no further push for `t6` while it stays `blocked`

#### Scenario: Host clock does not shift the delay

- **WHEN** the hub receives at time T a `status` frame moving `t6` to `blocked` whose `at` is T − 10 minutes
- **THEN** the pending push for `t6` is due at T + 30 s

#### Scenario: Answered within 30 seconds

- **WHEN** `t6` moves to `blocked` at time T and a `status` frame reports `t6` as `working` at T+10 s
- **THEN** no push is sent for `t6`

#### Scenario: Snapshot does not trigger

- **WHEN** the `macmini` agent reconnects and its snapshot lists `t6` as `blocked`, after no `status` frame for `t6` since the previous snapshot
- **THEN** no pending push is created for `t6`

##### Example: transitions

| Stored status | Frame | Pending push after the frame |
| ------------- | ----- | ---------------------------- |
| `working` | `status` blocked | created |
| absent | `status` blocked | created |
| `blocked` | `status` blocked (new statusMsg) | unchanged |
| `blocked` (pending exists) | `status` working | deleted |
| `blocked` (pending exists) | `snapshot` without `t6` | deleted |
| `working` | `snapshot` with `t6` blocked | none |


<!-- @trace
source: add-pwa-push
updated: 2026-12-10
code:
  - worker/package.json
  - worker/src/hub.ts
  - worker/public/icons/icon-512.png
  - worker/src/index.ts
  - shared/protocol.ts
  - worker/src/dashboard/push.ts
  - worker/vitest.config.ts
  - docs/setup.md
  - worker/scripts/make-icons.mjs
  - worker/tsconfig.dashboard.json
  - worker/src/dashboard/sw.ts
  - README.md
  - worker/public/icons/icon-180.png
  - worker/src/webpush.ts
  - demo/check.mjs
  - worker/public/manifest.webmanifest
  - worker/src/dashboard/main.ts
  - worker/tsconfig.json
  - demo/run.sh
  - worker/public/style.css
  - worker/public/icons/icon-192.png
  - worker/public/index.html
  - worker/src/dashboard/notify.ts
  - worker/wrangler.example.jsonc
tests:
  - worker/test/vapid-keys.ts
  - worker/test/push-disabled.test.ts
  - worker/test/push-sw.test.ts
  - worker/test/webpush.test.ts
  - worker/test/auth.test.ts
  - worker/test/push-badkey.test.ts
  - worker/test/push.test.ts
  - worker/test/env.d.ts
  - worker/test/helpers.ts
-->

---
### Requirement: Web Push delivery and cleanup

Each push SHALL be an HTTP POST to the subscription endpoint with a body encrypted per RFC 8291 (`Content-Encoding: aes128gcm`), an `Authorization: vapid t=<jwt>, k=<VAPID_PUBLIC_KEY>` header whose ES256 JWT carries `aud` equal to the endpoint's origin, `exp` at most 24 hours ahead, and `sub` equal to `VAPID_SUBJECT`, a `TTL` of `LIMITS.pushTtlSeconds` (3600), and `Urgency: high`. The encrypted payload SHALL be the JSON `{ "host", "address", "label" }`, where `label` is `terminalLabel` of the terminal, and SHALL NOT contain `statusMsg`, `cwd`, or screen text. A response of 404 or 410 SHALL delete that subscription. Any other non-2xx response, network error, or failure to encrypt the payload or sign the VAPID JWT (for example a malformed key) SHALL be logged with the endpoint origin and the status or the words `config error`, SHALL leave the subscription stored, without retry, and SHALL NOT stop the pushes to other subscriptions or the processing of other pending pushes.

#### Scenario: Malformed key fails like a push-service error

- **WHEN** `VAPID_PRIVATE_KEY` is not a valid P-256 scalar and a browser sends `push-test` for its stored endpoint
- **THEN** the browser receives `push-state` with `subscribed: true` and `error: "push_failed"`, a warning containing `config error` is logged, and the subscription stays stored

#### Scenario: Gone subscription removed

- **WHEN** a push to a stored subscription is answered with HTTP 410
- **THEN** that `sub:` entry is deleted and the other subscriptions still receive the push

#### Scenario: Payload excludes status detail

- **WHEN** `t6` with `where` `myAgent / push`, `cwd` `/Users/me/git/myAgent`, and statusMsg `approve Bash: git push` triggers a push
- **THEN** the decrypted payload is exactly `{ "host": "macmini", "address": "t6", "label": "myAgent / push" }`

#### Scenario: Encryption matches RFC 8291

- **WHEN** the encryption function is given the RFC 8291 Appendix A plaintext, receiver keys, auth secret, sender key pair and salt
- **THEN** it produces the Appendix A ciphertext byte for byte


<!-- @trace
source: add-pwa-push
updated: 2026-12-10
code:
  - worker/package.json
  - worker/src/hub.ts
  - worker/public/icons/icon-512.png
  - worker/src/index.ts
  - shared/protocol.ts
  - worker/src/dashboard/push.ts
  - worker/vitest.config.ts
  - docs/setup.md
  - worker/scripts/make-icons.mjs
  - worker/tsconfig.dashboard.json
  - worker/src/dashboard/sw.ts
  - README.md
  - worker/public/icons/icon-180.png
  - worker/src/webpush.ts
  - demo/check.mjs
  - worker/public/manifest.webmanifest
  - worker/src/dashboard/main.ts
  - worker/tsconfig.json
  - demo/run.sh
  - worker/public/style.css
  - worker/public/icons/icon-192.png
  - worker/public/index.html
  - worker/src/dashboard/notify.ts
  - worker/wrangler.example.jsonc
tests:
  - worker/test/vapid-keys.ts
  - worker/test/push-disabled.test.ts
  - worker/test/push-sw.test.ts
  - worker/test/webpush.test.ts
  - worker/test/auth.test.ts
  - worker/test/push-badkey.test.ts
  - worker/test/push.test.ts
  - worker/test/env.d.ts
  - worker/test/helpers.ts
-->

---
### Requirement: Test notification

On `{ "type": "push-test", "endpoint" }` for a stored endpoint, the hub SHALL send one push to that endpoint only, with payload `{ "host": "", "address": "", "label": "測試通知" }`, and SHALL reply `push-state` with `subscribed: true` and, when the push service answered other than 2xx or the request failed, `error: "push_failed"`. For an endpoint that is not stored it SHALL reply `subscribed: false`.

#### Scenario: Test to own device

- **WHEN** a browser with stored endpoint E sends `push-test` for E and the push service answers 201
- **THEN** exactly one push goes to E and the browser receives `push-state` with `subscribed: true` and no `error`


<!-- @trace
source: add-pwa-push
updated: 2026-12-10
code:
  - worker/package.json
  - worker/src/hub.ts
  - worker/public/icons/icon-512.png
  - worker/src/index.ts
  - shared/protocol.ts
  - worker/src/dashboard/push.ts
  - worker/vitest.config.ts
  - docs/setup.md
  - worker/scripts/make-icons.mjs
  - worker/tsconfig.dashboard.json
  - worker/src/dashboard/sw.ts
  - README.md
  - worker/public/icons/icon-180.png
  - worker/src/webpush.ts
  - demo/check.mjs
  - worker/public/manifest.webmanifest
  - worker/src/dashboard/main.ts
  - worker/tsconfig.json
  - demo/run.sh
  - worker/public/style.css
  - worker/public/icons/icon-192.png
  - worker/public/index.html
  - worker/src/dashboard/notify.ts
  - worker/wrangler.example.jsonc
tests:
  - worker/test/vapid-keys.ts
  - worker/test/push-disabled.test.ts
  - worker/test/push-sw.test.ts
  - worker/test/webpush.test.ts
  - worker/test/auth.test.ts
  - worker/test/push-badkey.test.ts
  - worker/test/push.test.ts
  - worker/test/env.d.ts
  - worker/test/helpers.ts
-->

---
### Requirement: Notification display and opening the session

The service worker SHALL show every received push as a notification with title `label`, body `<host> · 需要輸入` (body `可以收到通知` for a test push with empty `host`), and `tag` `<host>/<address>`. On `notificationclick` it SHALL close the notification and, when a dashboard window exists, focus it and post `{ "type": "open-session", "host", "address" }` to it; otherwise it SHALL open `/?host=<host>&address=<address>` (URL-encoded). The dashboard SHALL select that session on receiving the message, and on load with both query parameters SHALL select the session once a row with that host and address is listed, then remove the parameters from the address bar. An empty `host` SHALL open or focus the dashboard without selecting a session.

#### Scenario: Tap with the dashboard closed

- **WHEN** the owner taps a notification for host `macmini`, address `t6` while no dashboard window is open
- **THEN** a window opens at `/?host=macmini&address=t6` and the panel for `t6` on `macmini` is shown once `macmini`'s snapshot lists it

#### Scenario: Tap with the dashboard open

- **WHEN** the owner taps the same notification while a dashboard window is open on another session
- **THEN** that window is focused and switches to `t6` on `macmini` without reloading


<!-- @trace
source: add-pwa-push
updated: 2026-12-10
code:
  - worker/package.json
  - worker/src/hub.ts
  - worker/public/icons/icon-512.png
  - worker/src/index.ts
  - shared/protocol.ts
  - worker/src/dashboard/push.ts
  - worker/vitest.config.ts
  - docs/setup.md
  - worker/scripts/make-icons.mjs
  - worker/tsconfig.dashboard.json
  - worker/src/dashboard/sw.ts
  - README.md
  - worker/public/icons/icon-180.png
  - worker/src/webpush.ts
  - demo/check.mjs
  - worker/public/manifest.webmanifest
  - worker/src/dashboard/main.ts
  - worker/tsconfig.json
  - demo/run.sh
  - worker/public/style.css
  - worker/public/icons/icon-192.png
  - worker/public/index.html
  - worker/src/dashboard/notify.ts
  - worker/wrangler.example.jsonc
tests:
  - worker/test/vapid-keys.ts
  - worker/test/push-disabled.test.ts
  - worker/test/push-sw.test.ts
  - worker/test/webpush.test.ts
  - worker/test/auth.test.ts
  - worker/test/push-badkey.test.ts
  - worker/test/push.test.ts
  - worker/test/env.d.ts
  - worker/test/helpers.ts
-->

---
### Requirement: Notification control in the dashboard

When the dashboard has received `push-config`, it SHALL show a notification control in the header; without `push-config` it SHALL NOT show it. When the browser lacks `serviceWorker`, `PushManager`, or `Notification`, the control SHALL read `通知：未支援`, and on iOS outside standalone display mode SHALL add `請先加入主畫面`. Turning it on SHALL request notification permission from the click, subscribe with `applicationServerKey` set to the `push-config` key and `userVisibleOnly: true`, and send `push-subscribe`; the control SHALL show `通知已開啟` only after `push-state` with `subscribed: true`, and SHALL show the `error` text otherwise. Permission `denied` SHALL show `通知已被瀏覽器封鎖`. When on, it SHALL offer `測試` (sends `push-test`) and `關閉` (unsubscribes in the browser and sends `push-unsubscribe`). Each time the socket connects and the browser already holds a subscription, the dashboard SHALL send `push-subscribe` again for it. Before sending a held subscription, in both cases, the dashboard SHALL compare its `applicationServerKey` with the `push-config` key; when they differ it SHALL unsubscribe it in the browser, send `push-unsubscribe` for its endpoint, and subscribe again with the current key (only when permission is `granted`), so a changed VAPID key never leaves a subscription the push services reject.

#### Scenario: Turn notifications on

- **WHEN** the hub sent `push-config` and the owner clicks `開啟通知` and grants permission
- **THEN** the page sends `push-subscribe` with the browser's subscription and shows `通知已開啟` after the hub's `push-state` with `subscribed: true`

#### Scenario: Re-sent on reconnect

- **WHEN** the browser holds a subscription and the dashboard socket reconnects
- **THEN** the page sends `push-subscribe` with that subscription without any click

#### Scenario: Key changed since subscribing

- **WHEN** the browser holds a subscription created with key K1 and the hub's `push-config` carries key K2
- **THEN** the page unsubscribes the K1 subscription, sends `push-unsubscribe` for its endpoint, subscribes with K2, and sends `push-subscribe` only for the new subscription

#### Scenario: Push not configured

- **WHEN** the hub sends no `push-config`
- **THEN** the header shows no notification control

<!-- @trace
source: add-pwa-push
updated: 2026-12-10
code:
  - worker/package.json
  - worker/src/hub.ts
  - worker/public/icons/icon-512.png
  - worker/src/index.ts
  - shared/protocol.ts
  - worker/src/dashboard/push.ts
  - worker/vitest.config.ts
  - docs/setup.md
  - worker/scripts/make-icons.mjs
  - worker/tsconfig.dashboard.json
  - worker/src/dashboard/sw.ts
  - README.md
  - worker/public/icons/icon-180.png
  - worker/src/webpush.ts
  - demo/check.mjs
  - worker/public/manifest.webmanifest
  - worker/src/dashboard/main.ts
  - worker/tsconfig.json
  - demo/run.sh
  - worker/public/style.css
  - worker/public/icons/icon-192.png
  - worker/public/index.html
  - worker/src/dashboard/notify.ts
  - worker/wrangler.example.jsonc
tests:
  - worker/test/vapid-keys.ts
  - worker/test/push-disabled.test.ts
  - worker/test/push-sw.test.ts
  - worker/test/webpush.test.ts
  - worker/test/auth.test.ts
  - worker/test/push-badkey.test.ts
  - worker/test/push.test.ts
  - worker/test/env.d.ts
  - worker/test/helpers.ts
-->