#!/usr/bin/env bash
# Upload screenshots for a PR to the orphan assets ref and print <img> tags.
# Usage: scripts/pr-screenshot.sh <pr-number> <image> [image...]
# Env: PR_ASSETS_REF (default refs/pr-assets/main), PR_ASSETS_REMOTE (default origin),
#      PR_SCREENSHOT_KEEP=1 keeps the input files, PR_SCREENSHOT_WIDTH (default 300).
# The ref sits outside refs/heads on purpose: no branch-list entry, no push banner, no CI.
set -euo pipefail

GIT=/usr/bin/git
REF="${PR_ASSETS_REF:-refs/pr-assets/main}"
REMOTE="${PR_ASSETS_REMOTE:-origin}"

if [ "$#" -lt 2 ]; then
    echo "usage: pr-screenshot.sh <pr-number> <image> [image...]" >&2
    exit 2
fi
PR="$1"
shift
case "$PR" in
'' | *[!0-9]*)
    echo "pr-number must be numeric, got: $PR" >&2
    exit 2
    ;;
esac
for file in "$@"; do
    [ -f "$file" ] || {
        echo "not a file: $file" >&2
        exit 2
    }
done

REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)
INDEX=$(mktemp "${TMPDIR:-/tmp}/pr-assets-index.XXXXXX")
trap 'rm -f "$INDEX"' EXIT

upload() {
    local parent=""
    if $GIT fetch --quiet "$REMOTE" "$REF" 2>/dev/null; then
        parent=$($GIT rev-parse FETCH_HEAD)
    fi

    rm -f "$INDEX"
    if [ -n "$parent" ]; then
        GIT_INDEX_FILE="$INDEX" $GIT read-tree "$parent"
    else
        GIT_INDEX_FILE="$INDEX" $GIT read-tree --empty
    fi

    local existing=0
    if [ -n "$parent" ]; then
        existing=$($GIT ls-tree --name-only "$parent" ".pr-assets/$PR/" 2>/dev/null | grep -c '/asset[0-9]*\.' || true)
    fi

    PATHS=()
    local n=$existing
    for file in "$@"; do
        n=$((n + 1))
        local ext="${file##*.}"
        ext=$(printf "%s" "$ext" | tr "[:upper:]" "[:lower:]")
        local path=".pr-assets/$PR/asset$n.$ext"
        local blob
        blob=$($GIT hash-object -w "$file")
        GIT_INDEX_FILE="$INDEX" $GIT update-index --add --cacheinfo "100644,$blob,$path"
        PATHS+=("$path")
    done

    local tree commit
    tree=$(GIT_INDEX_FILE="$INDEX" $GIT write-tree)
    if [ -n "$parent" ]; then
        commit=$(echo "PR #$PR screenshots" | $GIT commit-tree "$tree" -p "$parent")
    else
        commit=$(echo "PR #$PR screenshots" | $GIT commit-tree "$tree")
    fi
    $GIT push --quiet "$REMOTE" "${commit}:${REF}" || return 1
    COMMIT="$commit"
}

# One retry covers another upload landing on the ref between fetch and push.
upload "$@" || upload "$@"

if [ "${PR_SCREENSHOT_KEEP:-}" != "1" ]; then
    rm -f -- "$@"
fi

WIDTH="${PR_SCREENSHOT_WIDTH:-300}"
for path in "${PATHS[@]}"; do
    echo "<img src=\"https://github.com/$REPO/blob/$COMMIT/$path?raw=true\" alt=\"$(basename "$path")\" width=\"$WIDTH\">"
done
