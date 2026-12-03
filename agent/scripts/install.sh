#!/bin/bash
# Install, update or remove the claude-session-remote host agent on this Mac (launchd, runs as you).
#
#   agent/scripts/install.sh              install, or reload after `git pull` (reuses the existing config)
#   agent/scripts/install.sh --reconfigure  ask for the hub URL and credentials again
#   agent/scripts/install.sh --uninstall    stop the agent and remove the launchd job (config is kept)
#
# Values can come from the environment instead of prompts (never pass secrets as arguments):
#   CSR_HUB_URL               wss://<your worker host>/agent
#   CSR_HOST_TOKEN            this computer's entry of the Worker's AGENT_TOKENS (at least 32 characters)
#   CSR_ACCESS_CLIENT_ID      Cloudflare Access service token client id
#   CSR_ACCESS_CLIENT_SECRET  Cloudflare Access service token client secret
#   CSR_NODE                  absolute path to Node 26+ (default: `command -v node`)
#   CSR_HC                    path to herdr-core (default: ~/.local/bin/herdr-core)
#
# Before the agent starts, the script checks that the hub is behind Cloudflare Access and that the
# Worker rejects a wrong bearer token. It refuses to start the agent when either check fails.

set -euo pipefail

LABEL=com.myagent.claude-session-remote
AGENT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
CONFIG_DIR="$HOME/.config/claude-session-remote"
CONFIG="$CONFIG_DIR/agent.json"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/claude-session-remote.log"
DOMAIN="gui/$(id -u)"

die() { echo "error: $*" >&2; exit 1; }
say() { echo "==> $*"; }

[ "$(uname -s)" = Darwin ] || die "this script installs a launchd job and runs on macOS only"

unload() {
  if launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    # bootout returns before the job is fully gone; wait so bootstrap does not fail.
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1 || break
      sleep 0.5
    done
  fi
}

MODE=install
case "${1:-}" in
  "") ;;
  --reconfigure) MODE=reconfigure ;;
  --uninstall) MODE=uninstall ;;
  -h|--help) sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *) die "unknown option: $1 (see --help)" ;;
esac

if [ "$MODE" = uninstall ]; then
  unload
  rm -f "$PLIST"
  say "agent stopped and launchd job removed; config kept at $CONFIG (delete it yourself if you want)"
  exit 0
fi

# --- Node 26+ ---------------------------------------------------------------------------------
NODE="${CSR_NODE:-$(command -v node || true)}"
[ -n "$NODE" ] && [ -x "$NODE" ] || die "Node 26+ not found; install it or set CSR_NODE=/absolute/path/to/node"
case "$NODE" in /*) ;; *) die "CSR_NODE must be an absolute path (launchd does not read your PATH)" ;; esac
NODE_MAJOR="$("$NODE" -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 26 ] || die "Node $NODE_MAJOR at $NODE is too old; the agent needs Node 26+"
case "$NODE" in
  */.nvm/versions/*|*/.fnm/*|*/.volta/tools/image/*)
    echo "note: $NODE contains a version number; re-run this script after upgrading Node." ;;
esac

# --- herdr-core -------------------------------------------------------------------------------
HC="${CSR_HC:-$HOME/.local/bin/herdr-core}"
[ -x "$HC" ] || die "herdr-core not found at $HC; install Herdr first or set CSR_HC"

# --- config -----------------------------------------------------------------------------------
ask() { # ask VAR "prompt" [secret]
  local var="$1" prompt="$2" secret="${3:-}" val
  val="${!var:-}"
  while [ -z "$val" ]; do
    if [ -n "$secret" ]; then
      read -r -s -p "$prompt: " val; echo
    else
      read -r -p "$prompt: " val
    fi
  done
  printf -v "$var" '%s' "$val"
}

if [ ! -f "$CONFIG" ] || [ "$MODE" = reconfigure ]; then
  say "writing $CONFIG"
  ask CSR_HUB_URL "Hub URL (wss://<your worker host>/agent)"
  ask CSR_HOST_TOKEN "This computer's host token (from AGENT_TOKENS)" secret
  ask CSR_ACCESS_CLIENT_ID "Access service token Client ID"
  ask CSR_ACCESS_CLIENT_SECRET "Access service token Client Secret" secret
  mkdir -p "$CONFIG_DIR"
  chmod 700 "$CONFIG_DIR"
  (
    umask 077
    CSR_HUB_URL="$CSR_HUB_URL" CSR_HOST_TOKEN="$CSR_HOST_TOKEN" \
    CSR_ACCESS_CLIENT_ID="$CSR_ACCESS_CLIENT_ID" CSR_ACCESS_CLIENT_SECRET="$CSR_ACCESS_CLIENT_SECRET" \
    CSR_HC_PATH="$HC" CSR_DEFAULT_HC="$HOME/.local/bin/herdr-core" \
      "$NODE" -e '
        const e = process.env;
        const cfg = { hubUrl: e.CSR_HUB_URL, token: e.CSR_HOST_TOKEN, accessClientId: e.CSR_ACCESS_CLIENT_ID, accessClientSecret: e.CSR_ACCESS_CLIENT_SECRET };
        if (e.CSR_HC_PATH !== e.CSR_DEFAULT_HC) cfg.hcPath = e.CSR_HC_PATH;
        process.stdout.write(JSON.stringify(cfg, null, 2) + "\n");
      ' > "$CONFIG.tmp"
  )
  mv "$CONFIG.tmp" "$CONFIG"
  chmod 600 "$CONFIG"
else
  say "reusing $CONFIG (use --reconfigure to change it)"
fi
chmod 600 "$CONFIG"

# Read back what the agent will use, through the agent's own validation rules.
read_cfg() { "$NODE" -e 'const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.stdout.write(String(c[process.argv[2]] ?? ""))' "$CONFIG" "$1"; }
HUB_URL="$(read_cfg hubUrl)"
case "$HUB_URL" in wss://*/agent) ;; *) die "hubUrl in $CONFIG must look like wss://<host>/agent (got: $HUB_URL)" ;; esac
TOKEN_LEN="$(read_cfg token | wc -c | tr -d ' ')"
[ "$TOKEN_LEN" -ge 32 ] || die "token in $CONFIG is shorter than 32 characters"
HTTPS_URL="https://${HUB_URL#wss://}"

# --- access checks (before anything starts) ---------------------------------------------------
say "checking that $HTTPS_URL is protected"
WS_HEADERS=(-H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==')

# 1. Without credentials, Cloudflare Access must redirect to its login page.
read -r CODE LOC < <(curl -s -o /dev/null --max-time 15 -w '%{http_code} %{redirect_url}\n' "${WS_HEADERS[@]}" "$HTTPS_URL" || echo "000 -")
case "$CODE $LOC" in
  "302 https://"*.cloudflareaccess.com/*) echo "    no credentials -> 302 to Access login: ok" ;;
  *) die "without credentials $HTTPS_URL answered $CODE ${LOC:-}; expected a 302 to <team>.cloudflareaccess.com. Put the Worker behind a Cloudflare Access application first (docs/setup.md step 3)." ;;
esac

# 2. With the service token but a wrong bearer, the Worker itself must refuse with 401.
# Headers go through a temporary file so the secret never shows up in `ps`.
HDR="$(mktemp)"
trap 'rm -f "$HDR"' EXIT
chmod 600 "$HDR"
printf 'CF-Access-Client-Id: %s\nCF-Access-Client-Secret: %s\nAuthorization: Bearer wrong-token\n' \
  "$(read_cfg accessClientId)" "$(read_cfg accessClientSecret)" > "$HDR"
CODE="$(curl -s -o /dev/null --max-time 15 -w '%{http_code}' -H @"$HDR" "${WS_HEADERS[@]}" "$HTTPS_URL" || echo 000)"
rm -f "$HDR"
case "$CODE" in
  401) echo "    service token + wrong bearer -> 401: ok" ;;
  302|403) die "the service token was not accepted ($CODE): check the Client ID/Secret and that the Access application has a Service Auth rule for this token" ;;
  *) die "service token + wrong bearer answered $CODE; expected 401. Check ACCESS_TEAM_DOMAIN/ACCESS_AUD in worker/wrangler.jsonc and that AGENT_TOKENS is set (docs/setup.md step 4)." ;;
esac

# --- launchd ----------------------------------------------------------------------------------
say "installing launchd job $LABEL"
mkdir -p "$(dirname "$PLIST")" "$(dirname "$LOG")"
sed -e "s#__NODE__#$NODE#" -e "s#__AGENT_DIR__#$AGENT_DIR#" -e "s#__HOME__#$HOME#g" \
  "$AGENT_DIR/launchd/$LABEL.plist.template" > "$PLIST.tmp"
plutil -lint "$PLIST.tmp" >/dev/null
mv "$PLIST.tmp" "$PLIST"
unload
START_LINES="$( [ -f "$LOG" ] && wc -l < "$LOG" | tr -d ' ' || echo 0)"
launchctl bootstrap "$DOMAIN" "$PLIST"

say "waiting for the agent to reach the hub"
for _ in $(seq 1 20); do
  if [ -f "$LOG" ] && tail -n "+$((START_LINES + 1))" "$LOG" | grep -q "connected to hub"; then
    say "done: the agent is connected. Log: $LOG"
    exit 0
  fi
  sleep 1
done
echo "The agent did not report a connection within 20 s. Last log lines:" >&2
[ -f "$LOG" ] && tail -n 15 "$LOG" >&2
exit 1
