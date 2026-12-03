#!/usr/bin/env bash
# Live loop for the Rune port: whenever the branch gets a new commit, rebuild "Milagre Rune.app" from a clean export
# of HEAD, swap it into ~/Applications and reopen it. A HEAD that doesn't build, or a build that doesn't reach its
# first frame, leaves the running app alone. Ctrl-C stops the loop.
#
#   scripts/live-macos.sh              # poll every 5 s
#   LIVE_INTERVAL=2 scripts/live-macos.sh
set -u
cd "$(dirname "$0")/.." || exit 1
interval="${LIVE_INTERVAL:-5}"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$PWD/target/agent-release}"
log="${TMPDIR:-/tmp}/milagre-rune-live.log"
last=""
while true; do
  head=$(git rev-parse --short=8 HEAD 2>/dev/null)
  if [ -n "$head" ] && [ "$head" != "$last" ]; then
    echo "[$(date +%H:%M:%S)] building $head"
    if scripts/bundle-macos.sh --launch >"$log" 2>&1; then
      echo "[$(date +%H:%M:%S)] running $head"
    else
      echo "[$(date +%H:%M:%S)] $head did not install; see $log"
    fi
    last="$head"
  fi
  sleep "$interval"
done
