## Why

The dashboard's installed name is hard-coded: the manifest says `Claude sessions` / `Claude`, and the page's `<title>`, header `<h1>` and `apple-mobile-web-app-title` repeat it. Every person deploys their own Worker, and someone running more than one deployment (or wanting their own label on the home screen) cannot tell them apart or rename the app without editing tracked files.

## What Changes

- New optional Worker vars `APP_NAME` and `APP_SHORT_NAME` in `wrangler.jsonc`.
- The Worker serves `/manifest.webmanifest` with `name` and `short_name` taken from those vars; every other manifest field is unchanged.
- The Worker serves the dashboard page with `<title>` and the header `<h1>` set to the app name, and `apple-mobile-web-app-title` set to the short name, escaped as text.
- Left empty or unset, the names stay `Claude sessions` / `Claude`, so existing deployments look the same after upgrading.
- `worker/wrangler.example.jsonc` and `docs/setup.md` document the two vars.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `session-dashboard`: the "Installable as a home-screen app" requirement takes the manifest `name` / `short_name` and the page title from configuration instead of fixed strings.

## Impact

- Affected specs: `session-dashboard`
- Affected code: worker/src/index.ts, new worker/src/app-name.ts, new worker/test/app-name.test.ts and worker/test/app-name-served.test.ts, worker/test/auth.test.ts, worker/wrangler.example.jsonc, worker/vitest.config.ts, docs/setup.md (worker/public/index.html and worker/public/manifest.webmanifest keep the default names as-is)
- No new dependencies; uses the Workers runtime's HTMLRewriter.
