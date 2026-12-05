## 1. Tests for framing headers

- [x] 1.1 Add a `describe("Worker responses forbid framing")` block to `worker/test/auth.test.ts` covering the spec scenarios: `GET /` and `GET /app.js` with a valid email JWT (from `makeJwt({ email: ... })`) each carry `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY` whatever their status, and `GET /` without a JWT returns 403 with the same two headers. Verify: `npx vitest run test/auth.test.ts` in `worker/` shows these new tests failing before task 2.1, as intended, while the existing tests pass.

## 2. Header wrapper in the Worker

- [x] 2.1 [after: 1.1] Make every non-101 response of the Worker's default `fetch` in `worker/src/index.ts` carry both framing headers, following the design decisions "Set the headers in the Worker's fetch handler, not in a `_headers` file", "Leave HTTP 101 responses untouched" and "Send both headers": copy the response (`new Response(res.body, res)`) and set the two headers, returning HTTP 101 responses as they are. Verify: `npx vitest run test/auth.test.ts` in `worker/` passes, including the task 1.1 tests and the existing "Request with valid Access JWT: the hub accepts the socket tagged ui" test, which shows the WebSocket upgrade is unaffected.
- [x] 2.2 [after: 2.1] Confirm the whole requirement "Worker responses forbid framing" holds with no regression elsewhere. Verify: `npm test` in `worker/` exits 0 and `npx tsc --noEmit -p worker/tsconfig.json` reports no errors.
