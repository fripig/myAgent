## Why

Claude Code sessions run inside the Herdr desktop app on two computers (this MacBook and the macmini), currently 20+ live sessions. Claude Code Remote Control can drive one session at a time, but its session list cannot tell sessions apart, does not show which session is waiting for an approval, and mixes machines together, so answering an approval from a phone means hunting through the list. A self-hosted web page that lists every session by its Herdr workspace/tab name, puts sessions waiting for input on top, and lets the user answer or send a prompt in place removes that hunting without exposing the computers to inbound network traffic.

## What Changes

- Add a Cloudflare Worker with one SQLite-backed Durable Object ("hub") that relays WebSocket messages between the web page and the host agents. It uses the WebSocket Hibernation API so idle connections accrue no Durable Object duration charges on the owner's Workers Paid plan.
- Protect the web page with Cloudflare Access (Zero Trust Free plan) restricted to the owner's email; the hub additionally verifies the Access JWT, and authenticates each host agent with its own bearer token.
- Add a host agent that runs on each computer (initially this MacBook and the macmini), started by launchd. It dials out to the hub, is the only component that touches herdr-core, and reports and acts on only that computer's own terminals, so one computer sleeping leaves the other usable.
- The host agent exposes exactly six actions, mapped to herdr-core (`hc`) commands: list terminals, stream status changes, read a terminal screen, send a prompt, press an allowlisted key, interrupt. Input actions are accepted only for terminals whose agent is `claude-code`; every other `hc` capability (`exec`, `run`, `file`, `attach`, input to shell terminals) is refused.
- Add a single-page web dashboard: sessions grouped by machine and Herdr workspace/tab name, sessions waiting for input pinned on top, a screen view, approval key buttons, a prompt box, and an interrupt button.

## Non-Goals (optional)

Recorded in design.md.

## Capabilities

### New Capabilities

- `relay-hub`: Cloudflare Worker and Durable Object that authenticate the browser (Access JWT) and each host agent (per-host bearer token) and relay messages between them by host, with defined behavior when a host's agent is offline.
- `host-agent`: Process on each host computer that connects outbound to the hub, translates the six allowed actions into herdr-core commands, enforces the action/terminal/key allowlist, and throttles status events.
- `session-dashboard`: Web page that lists Claude Code sessions grouped by host computer, highlights sessions waiting for input with what they are waiting for, and lets the owner read a screen, answer with allowlisted keys, send a prompt, or interrupt.

### Modified Capabilities

(none)

## Impact

- New code: a Cloudflare Worker project (Worker, Durable Object, static dashboard page, wrangler.jsonc) and a host agent with its launchd plist, installed on each host computer; exact directory layout is set in design.md.
- New Cloudflare resources on the owner's account: one Worker, one Durable Object namespace (SQLite), one Access application and policy. Expected cost: within the owner's existing Workers Paid plan allowance; Access stays on the Zero Trust Free plan (one user).
- Depends on herdr-core (`hc`, the engine of the Herdr desktop app) being installed and running on each host computer.
- New secret: one token per host computer, stored together in the Worker secret `AGENT_TOKENS` and individually in each host agent's local configuration.
