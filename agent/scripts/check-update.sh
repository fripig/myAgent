#!/bin/bash
# Check whether this Mac's host agent is up to date. Changes nothing.
#
#   agent/scripts/check-update.sh
#
# Compares three versions:
#   running  the version the launchd agent logged when it started (~/Library/Logs/claude-session-remote.log)
#   on disk  agent/package.json in this checkout
#   latest   the newest GitHub release of this checkout's origin repository (vX.Y.Z tag)
# and prints what to run next.
#
# Exit codes: 0 up to date, 2 an update or a reload is needed, 1 the check itself failed.
# Environment: CSR_REPO=owner/name overrides the repository read from `git remote get-url origin`.

set -euo pipefail

LABEL=com.myagent.claude-session-remote
AGENT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
REPO_DIR="$(cd "$AGENT_DIR/.." && pwd)"
LOG="$HOME/Library/Logs/claude-session-remote.log"

die() { echo "error: $*" >&2; exit 1; }

# x.y.z of $1 is older than x.y.z of $2.
older() { [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -t. -k1,1n -k2,2n -k3,3n | head -1)" = "$1" ]; }

disk="$(sed -n 's/^ *"version": *"\([0-9][0-9.]*\)".*/\1/p' "$AGENT_DIR/package.json" | head -1)"
[ -n "$disk" ] || die "no version in $AGENT_DIR/package.json"

running=""
if launchctl print "gui/$(id -u)/$LABEL" 2>/dev/null | grep -q 'state = running'; then
  running="$( (grep -o 'agent v[0-9][0-9.]* starting' "$LOG" 2>/dev/null || true) | tail -1 | sed 's/agent v\(.*\) starting/\1/')"
  [ -n "$running" ] || running="unknown"
else
  running="not running"
fi

repo="${CSR_REPO:-}"
if [ -z "$repo" ]; then
  origin="$(git -C "$REPO_DIR" remote get-url origin 2>/dev/null || true)"
  repo="$(printf '%s' "$origin" | sed -n 's#^.*github\.com[:/]\([^/]*/[^/]*\)$#\1#p' | sed 's/\.git$//')"
  [ -n "$repo" ] || die "origin is not a GitHub repository ($origin); set CSR_REPO=owner/name"
fi
case "$repo" in */*) ;; *) die "CSR_REPO must be owner/name" ;; esac

body="$(curl -fsS --max-time 15 -H 'Accept: application/vnd.github+json' "https://api.github.com/repos/$repo/releases/latest" 2>/dev/null)" \
  || die "could not read the latest release of $repo from GitHub"
tag="$(printf '%s' "$body" | sed -n 's/^ *"tag_name": *"\([^"]*\)".*/\1/p' | head -1)"
latest="${tag#v}"
printf '%s' "$latest" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || die "latest release tag of $repo is not vX.Y.Z (got \"$tag\")"

echo "running: $running"
echo "on disk: $disk"
echo "latest:  $latest ($repo)"

status=0
if older "$disk" "$latest"; then
  echo "==> update available: v$disk -> v$latest"
  echo "    cd $REPO_DIR && git pull && agent/scripts/install.sh"
  status=2
elif [ "$running" = "not running" ]; then
  echo "==> the agent is not running: agent/scripts/install.sh"
  status=2
elif [ "$running" != "$disk" ]; then
  # "unknown": started before agents logged their version, so it predates v0.1.0.
  echo "==> the running agent ($running) is not the version on disk ($disk): reload it"
  echo "    cd $REPO_DIR && agent/scripts/install.sh"
  status=2
else
  echo "==> up to date"
fi
exit "$status"
