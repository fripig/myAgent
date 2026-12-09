## Context

The dashboard files under `worker/public/` are static assets served through the `ASSETS` binding with `run_worker_first: true`, so every request already passes through the `route` function in `worker/src/index.ts` (Access check, then `env.ASSETS.fetch`). The names `Claude sessions` (manifest `name`, `<title>`, header `<h1>`) and `Claude` (manifest `short_name`, `apple-mobile-web-app-title`) are literal text in `worker/public/manifest.webmanifest` and `worker/public/index.html`. Each person deploys their own Worker and configures it through `vars` in their gitignored `worker/wrangler.jsonc`.

## Goals / Non-Goals

**Goals:**

- A deployer sets `APP_NAME` / `APP_SHORT_NAME` in `vars` and, after `wrangler deploy`, the manifest, page title, header and iOS home-screen title show those names.
- With both vars empty or unset, every response is byte-for-byte what users see today, apart from dropped validators (see Decisions).

**Non-Goals:**

- Renaming from inside the dashboard (stored in the Durable Object). Rejected: installed PWAs generally pick up a new name only on reinstall, and deploy-time config fits the one-Worker-per-person model.
- The service worker's fallback notification title (`Claude sessions`, used only when a push payload fails to parse) stays fixed; normal notifications already use the session label.
- Custom icons, colours, or `start_url`.
- Changing the name in already-installed PWAs; the browser decides when to refresh them.

## Decisions

### Names come from Worker vars, applied at response time

`APP_NAME` and `APP_SHORT_NAME` are optional string vars. Each is trimmed; an empty result counts as unset. Resolution: `name = APP_NAME || "Claude sessions"`; `short_name = APP_SHORT_NAME || APP_NAME || "Claude"` (a deployer who only sets `APP_NAME` gets it everywhere). Alternative considered: a build step that rewrites the files in `public/` — rejected because the files are tracked and shared across deployers.

### Manifest rewritten as JSON, page rewritten with HTMLRewriter

For `GET /manifest.webmanifest` with a 200 asset response, the Worker parses the JSON, sets `name` and `short_name`, and returns `JSON.stringify` of it with `Content-Type: application/manifest+json`. For an HTML response of `/` (or `/index.html`), `HTMLRewriter` sets the text of `title` and `header.bar h1` with `setInnerContent(value)` (text mode, which escapes `<`, `>`, `&`) and the `content` attribute of `meta[name="apple-mobile-web-app-title"]` with `setAttribute`. `setAttribute` escapes only `"`, so the value has `&` replaced by `&amp;` first; without it a name containing `&lt;` would be decoded into `<` by the browser (found during apply). No other hand-written escaping. Alternative: string replace on the HTML — rejected, it needs manual escaping and breaks silently if the markup changes.

### Rewritten responses drop ETag and Last-Modified

The assets binding answers conditional requests with 304 based on the static file. After a var change the browser could keep a cached page with the old name, so rewritten responses remove `ETag` and `Last-Modified` and set `Cache-Control: no-cache`. Because the static file does not change on a rename, a browser still holding the default-name copy would get a 304 for its old ETag; so for `/`, `/index.html` and `/manifest.webmanifest` the Worker removes `If-None-Match` and `If-Modified-Since` before asking the assets binding, which then always answers 200 (found in review). A `HEAD` manifest response has no body and is returned with the rewritten headers only. Non-200 responses (404) pass through unchanged. The rewrite applies only when a name var is set, so default deployments keep today's caching.

## Implementation Contract

- **Behavior**: with `APP_NAME="Studio"`, `APP_SHORT_NAME="St"`, a signed-in `GET /manifest.webmanifest` returns 200 JSON with `name: "Studio"`, `short_name: "St"` and every other field as in `worker/public/manifest.webmanifest`; `GET /` returns HTML whose `<title>` and header `<h1>` are `Studio` and whose `apple-mobile-web-app-title` content is `St`.
- **Fallbacks**: only `APP_NAME="Studio"` → `short_name` and the Apple title are `Studio`. Both unset, empty, or whitespace → `Claude sessions` / `Claude`, and the asset response is returned without rewriting.
- **Escaping**: `APP_NAME='A <b>&"x'` appears in the page as text (`A &lt;b&gt;&amp;"x` inside `<title>`/`<h1>`, no `<b>` element) and as a JSON string in the manifest.
- **Access**: the rewrite happens after the existing Access check; unauthenticated requests still get 403.
- **Interface**: `Env` gains `APP_NAME?: string` and `APP_SHORT_NAME?: string`. `worker/wrangler.example.jsonc` lists both as empty strings with a comment; `docs/setup.md` explains them and notes an installed app may need reinstalling to show a new name.
- **Acceptance**: `worker/test/app-name.test.ts` covers name resolution; `worker/test/app-name-served.test.ts` covers served custom names, the `APP_NAME`-only fallback and escaping; `worker/test/auth.test.ts` covers default names; `npm test` in `worker/` passes.
- **In scope**: manifest `name`/`short_name`, page `<title>`, header `<h1>`, `apple-mobile-web-app-title`, docs. **Out of scope**: service worker strings, dashboard UI for renaming, icons.

## Risks / Trade-offs

- [Installed PWAs keep the old name until the browser refreshes the manifest or the user reinstalls] → documented in `docs/setup.md`.
- [Dropping validators on rewritten responses costs a full page download each load] → the page is small, and default deployments are unaffected.
- [Header markup changes and `header.bar h1` no longer matches] → the custom-name test asserts the `<h1>` text, so it fails loudly.
