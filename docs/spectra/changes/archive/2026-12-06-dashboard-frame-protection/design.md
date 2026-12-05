## Context

The Worker in `worker/src/index.ts` checks the Access JWT on every request, then either upgrades `/agent` and `/ws` to WebSockets through the hub Durable Object or returns the dashboard files through `env.ASSETS.fetch`. No response sets framing headers today, so a page on any site can load the signed-in dashboard in an `<iframe>`.

## Goals / Non-Goals

**Goals:**

- Browsers refuse to render any Worker response inside a frame, on every path and status the Worker returns as a document.

**Non-Goals:**

- A full Content-Security-Policy beyond `frame-ancestors`.
- Changing the Cloudflare Access login page, which Cloudflare serves.
- Any change to the host agent or the dashboard scripts.

## Decisions

### Set the headers in the Worker's fetch handler, not in a `_headers` file

The Worker's default `fetch` wraps its result: when the response status is not 101, it returns a copy whose headers add `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY`. A copy is needed because the assets binding returns immutable headers (`new Response(res.body, res)` then `headers.set`).

Alternative considered: a `worker/public/_headers` file. Rejected because it applies only to static asset responses, not to the Worker's own 401/403/426 responses, and because the Worker tests may not run the asset header rules, leaving the behavior untested.

### Leave HTTP 101 responses untouched

A WebSocket upgrade response carries the `webSocket` object; rebuilding it risks dropping the socket, and a 101 response is never rendered as a document, so framing headers add nothing there.

### Send both headers

`frame-ancestors 'none'` is the current standard; `X-Frame-Options: DENY` covers browsers that ignore `frame-ancestors`. Both say the same thing, so they cannot conflict.

## Risks / Trade-offs

- [Risk] A future need to embed the dashboard in a frame (for example inside another tool) would be blocked. → Mitigation: change the header value in the one wrapper when that need appears.
- [Risk] Another Worker path added later that returns a 101 without being a WebSocket is impossible in practice; only upgrades return 101.
