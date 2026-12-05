## Problem

The dashboard can be loaded inside an `<iframe>` by any other website. Because the owner's browser already holds the Cloudflare Access cookie, a malicious page can frame the signed-in dashboard invisibly and trick the owner into clicking its controls (clickjacking): answering a permission prompt, sending a key, or closing a session on a host computer.

## Root Cause

Neither the Worker (`worker/src/index.ts`) nor the dashboard page (`worker/public/index.html`) sends `Content-Security-Policy: frame-ancestors` or `X-Frame-Options`, so browsers allow cross-site framing by default. The existing `Origin` check on `/ws` stops another page from opening the socket itself, but not from framing the real page.

## Proposed Solution

- Every HTTP response the Worker produces (dashboard files and the 401/403/426 error responses) carries `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY`, so modern and older browsers both refuse to render the dashboard in any frame.
- The WebSocket upgrade responses (HTTP 101 on `/ws` and `/agent`) are left unchanged: they are not documents and cannot be framed.

### Capabilities

- New Capabilities: none
- Modified Capabilities: `relay-hub` (adds the requirement "Worker responses forbid framing")

## Non-Goals

- A full Content-Security-Policy (script-src, style-src and so on): it could break the dashboard's styles and scripts and needs its own review. Only `frame-ancestors` is set.
- The Cloudflare Access login page: it is served by Cloudflare, not by this Worker.
- Removing other hosts' tokens stored on this computer: the owner decided to keep them.
- Session names that start with `-`: verified with `claude -n --version` that claude takes the next argument as the name value, so no change is needed.

## Success Criteria

- A request for `/` and for `/app.js` with a valid Access JWT returns `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY`, shown by a Worker test.
- A 403 response (no Access JWT) carries the same two headers, shown by a Worker test.
- A successful WebSocket upgrade to `/ws` still returns HTTP 101 and the hub accepts the socket, shown by the existing auth tests still passing.
- The full worker test suite (`npm test` in `worker/`) passes.

## Impact

- Affected code:
  - Modified: worker/src/index.ts, worker/test/auth.test.ts
  - New: none
  - Removed: none
