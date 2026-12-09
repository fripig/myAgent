## ADDED Requirements

### Requirement: Installable as a home-screen app

The dashboard SHALL link a web app manifest at `/manifest.webmanifest` with `crossorigin="use-credentials"`, so the Cloudflare Access cookie is sent when the browser fetches it. The manifest SHALL declare `name` `Claude sessions`, `short_name` `Claude`, `start_url` `/`, `scope` `/`, `display` `standalone`, `background_color` and `theme_color` `#101418`, and PNG icons of 192×192 and 512×512 pixels; the page SHALL also link a 180×180 `apple-touch-icon`. The page SHALL register the service worker `/sw.js` with scope `/` when `navigator.serviceWorker` exists. The service worker SHALL NOT register a `fetch` listener and SHALL NOT use the Cache API, so every request reaches the network and the Access check as before.

#### Scenario: Manifest fetched through Access

- **WHEN** a signed-in browser loads `/` and fetches the manifest
- **THEN** the manifest request carries the Access cookie and the Worker answers 200 with the manifest JSON

#### Scenario: No offline cache

- **WHEN** the service worker is active and the network is unreachable
- **THEN** loading `/` fails as it did before this change, and `caches.keys()` in the page returns an empty list
