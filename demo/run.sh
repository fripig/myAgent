#!/bin/bash
# Local demo of the dashboard with fictional data: wrangler dev + mock host agents + Chrome via Playwright.
#
#   demo/run.sh serve            start everything and keep it running; open the printed URL (Ctrl-C stops)
#   demo/run.sh check            run demo/check.mjs (exit 1 when a check fails)
#   demo/run.sh capture          screenshots + answer-flow animation into demo/out/
#   demo/run.sh capture --docs   same, then copy them into docs/images/ for the README
#
# Uses worker/wrangler.example.jsonc, never your personal wrangler.jsonc, and demo tokens passed with
# --var (they override worker/.dev.vars). Nothing here talks to herdr-core, git, or your real agents.

set -euo pipefail

MODE="${1:-}"
DOCS="${2:-}"
case "$MODE" in serve|check|capture) ;; *) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;; esac

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEMO="$ROOT/demo"
OUT="$DEMO/out"
PORT="${DEMO_PORT:-8799}"
URL="http://127.0.0.1:$PORT/"
export DEMO_URL="$URL"
mkdir -p "$OUT"

# A VAPID key pair for the demo only (fictional; never deploy it), so the page shows the notification control.
DEMO_VAPID_PUBLIC="BK-uFzGS6HwP3jJhhv3sPnBMb56-ZY_g9j6I6wArb7dsHD65YUhCz9mGmpx0HHmvxkqqrIZuvF3nLevll8qbyu0"
DEMO_VAPID_PRIVATE="CudqRVsemPHgwbuK-ZY_tF1aKea2kaXF4hrsQ221j6g"

TOKENS='{"studio":"demo-studio-token-0000000000000000000000","laptop":"demo-laptop-token-0000000000000000000000","buildbox":"demo-buildbox-token-000000000000000000000"}'

say() { echo "==> $*"; }
die() { echo "error: $*" >&2; exit 1; }

command -v node >/dev/null || die "node not found"
[ -d "/Applications/Google Chrome.app" ] || say "warning: Google Chrome not found in /Applications; Playwright uses channel \"chrome\""
if curl -s -o /dev/null "$URL" 2>/dev/null; then die "port $PORT is already in use; stop that server or set DEMO_PORT"; fi

[ -d "$DEMO/node_modules/playwright-core" ] || (say "installing demo dependencies"; cd "$DEMO" && npm install --silent)
[ -d "$ROOT/worker/node_modules" ] || (say "installing worker dependencies"; cd "$ROOT/worker" && npm install --silent)

WRANGLER_PID=""
AGENT_PID=""
cleanup() {
  [ -n "$AGENT_PID" ] && kill "$AGENT_PID" 2>/dev/null || true
  [ -n "$WRANGLER_PID" ] && kill "$WRANGLER_PID" 2>/dev/null || true
  wait 2>/dev/null || true
}
trap cleanup EXIT INT TERM

say "building the dashboard bundle"
(cd "$ROOT/worker" && npm run --silent build:ui >/dev/null 2>&1)

say "starting wrangler dev on $URL (log: demo/out/wrangler.log)"
(cd "$ROOT/worker" && exec npx wrangler dev --config wrangler.example.jsonc --ip 127.0.0.1 --port "$PORT" \
  --persist-to "$DEMO/.state" --var "DEV_SKIP_ACCESS:1" --var "AGENT_TOKENS:$TOKENS" \
  --var "VAPID_PUBLIC_KEY:$DEMO_VAPID_PUBLIC" --var "VAPID_PRIVATE_KEY:$DEMO_VAPID_PRIVATE" --var "VAPID_SUBJECT:mailto:demo@example.com") >"$OUT/wrangler.log" 2>&1 &
WRANGLER_PID=$!
for _ in $(seq 1 60); do
  curl -s -o /dev/null "$URL" 2>/dev/null && break
  kill -0 "$WRANGLER_PID" 2>/dev/null || { tail -20 "$OUT/wrangler.log" >&2; die "wrangler dev exited"; }
  sleep 1
done
curl -s -o /dev/null "$URL" || die "wrangler dev did not answer on $URL within 60 s"

start_agent() {
  [ -n "$AGENT_PID" ] && { kill "$AGENT_PID" 2>/dev/null || true; wait "$AGENT_PID" 2>/dev/null || true; }
  : >"$OUT/agent.log"
  node "$DEMO/mock-agent.mjs" "ws://127.0.0.1:$PORT/agent" >"$OUT/agent.log" 2>&1 &
  AGENT_PID=$!
  for _ in $(seq 1 20); do
    [ "$(grep -c ' connected$' "$OUT/agent.log" 2>/dev/null || true)" -ge 3 ] && return 0
    sleep 0.5
  done
  cat "$OUT/agent.log" >&2
  die "mock agents did not connect"
}
say "starting the mock agents (studio, laptop, buildbox)"
start_agent

case "$MODE" in
  serve)
    say "ready: open $URL (Ctrl-C stops everything)"
    wait "$WRANGLER_PID"
    ;;
  check)
    node "$DEMO/check.mjs"
    ;;
  capture)
    say "screenshots"
    node "$DEMO/shoot.mjs"
    if command -v img2webp >/dev/null; then
      say "answer-flow animation (fresh mock agents first: answering changes their state)"
      start_agent
      node "$DEMO/record.mjs"
    else
      say "img2webp not found (brew install webp); skipping the animation"
    fi
    if [ "$DOCS" = "--docs" ]; then
      mkdir -p "$ROOT/docs/images"
      cp "$OUT/01-list.png" "$ROOT/docs/images/list.png"
      cp "$OUT/02-answer.png" "$ROOT/docs/images/answer.png"
      cp "$OUT/03-issues.png" "$ROOT/docs/images/issues.png"
      cp "$OUT/04-spectra.png" "$ROOT/docs/images/spectra.png"
      cp "$OUT/05-spectra-doc.png" "$ROOT/docs/images/spectra-doc.png"
      cp "$OUT/06-skills.png" "$ROOT/docs/images/skills.png"
      cp "$OUT/07-skills-panel.png" "$ROOT/docs/images/skills-panel.png"
      [ -f "$OUT/answer-flow.webp" ] && cp "$OUT/answer-flow.webp" "$ROOT/docs/images/answer-flow.webp"
      say "copied into docs/images/; review with git diff --stat docs/images before committing"
    else
      say "done: demo/out/ (add --docs to copy into docs/images/)"
    fi
    ;;
esac
