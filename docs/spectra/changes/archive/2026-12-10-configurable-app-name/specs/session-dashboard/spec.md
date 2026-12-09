## MODIFIED Requirements

### Requirement: Installable as a home-screen app

The dashboard SHALL link a web app manifest at `/manifest.webmanifest` with `crossorigin="use-credentials"`, so the Cloudflare Access cookie is sent when the browser fetches it. The manifest SHALL declare `name` and `short_name` from the Worker configuration, `start_url` `/`, `scope` `/`, `display` `standalone`, `background_color` and `theme_color` `#101418`, and PNG icons of 192×192 and 512×512 pixels; the page SHALL also link a 180×180 `apple-touch-icon`. The app name SHALL be the trimmed `APP_NAME` var, or `Claude sessions` when it is unset or blank; the short name SHALL be the trimmed `APP_SHORT_NAME` var, or else the trimmed `APP_NAME`, or else `Claude`. The page's `<title>` and header `<h1>` SHALL show the app name and its `apple-mobile-web-app-title` SHALL carry the short name; the names SHALL appear as text, never as markup. The page SHALL register the service worker `/sw.js` with scope `/` when `navigator.serviceWorker` exists. The service worker SHALL NOT register a `fetch` listener and SHALL NOT use the Cache API, so every request reaches the network and the Access check as before.

#### Scenario: Manifest fetched through Access

- **WHEN** a signed-in browser loads `/` and fetches the manifest
- **THEN** the manifest request carries the Access cookie and the Worker answers 200 with the manifest JSON

#### Scenario: No offline cache

- **WHEN** the service worker is active and the network is unreachable
- **THEN** loading `/` fails as it did before this change, and `caches.keys()` in the page returns an empty list

#### Scenario: Default names

- **WHEN** neither `APP_NAME` nor `APP_SHORT_NAME` is set and a signed-in browser fetches the manifest and `/`
- **THEN** the manifest has `name` `Claude sessions` and `short_name` `Claude`, the `<title>` and `<h1>` are `Claude sessions`, and `apple-mobile-web-app-title` is `Claude`

#### Scenario: Configured names

- **WHEN** the Worker is deployed with configured names and a signed-in browser fetches the manifest and `/`
- **THEN** the manifest, `<title>`, `<h1>` and `apple-mobile-web-app-title` carry the configured names, and the other manifest fields are unchanged

##### Example: name resolution

| APP_NAME | APP_SHORT_NAME | name / title / h1 | short_name / apple title |
| -------- | -------------- | ----------------- | ------------------------ |
| (unset) | (unset) | Claude sessions | Claude |
| `Studio` | `St` | Studio | St |
| `Studio` | (unset) | Studio | Studio |
| `"  "` | `St` | Claude sessions | St |

#### Scenario: Name with markup characters

- **WHEN** `APP_NAME` is `A <b>&"x` and a signed-in browser loads `/`
- **THEN** the `<title>` and `<h1>` text is `A <b>&"x` with no `<b>` element in the page, and the manifest `name` is the JSON string `A <b>&"x`
