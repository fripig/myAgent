## ADDED Requirements

### Requirement: Worker responses forbid framing

Every HTTP response the Worker returns other than a WebSocket upgrade (HTTP 101) SHALL carry the header `Content-Security-Policy: frame-ancestors 'none'` and the header `X-Frame-Options: DENY`, so that no other page can render the dashboard inside a frame and trick the signed-in owner into clicking its controls. This SHALL hold for dashboard files served from the assets binding and for the Worker's own error responses (HTTP 401, 403 and 426). A WebSocket upgrade response (HTTP 101 on `/ws` or `/agent`) SHALL be returned unchanged.

#### Scenario: Dashboard page cannot be framed

- **WHEN** a request to `/` carries a valid Access JWT with an `email` claim
- **THEN** the response carries `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY`

#### Scenario: Dashboard script response carries the same headers

- **WHEN** a request to `/app.js` carries a valid Access JWT with an `email` claim
- **THEN** the response carries `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY`

#### Scenario: Refused request carries the same headers

- **WHEN** a request to `/` arrives without a `Cf-Access-Jwt-Assertion` header and `DEV_SKIP_ACCESS` is not `1`
- **THEN** the Worker responds with HTTP 403 carrying `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY`

#### Scenario: WebSocket upgrade is unaffected

- **WHEN** a WebSocket upgrade to `/ws` carries a valid Access JWT with an `email` claim and an `Origin` equal to the request URL's origin
- **THEN** the Worker responds with HTTP 101 and the hub accepts the socket tagged `ui`
