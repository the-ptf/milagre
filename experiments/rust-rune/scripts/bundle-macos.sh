#!/usr/bin/env bash
# Package the Rune port as "Milagre Rune.app" (bundle id com.milagre.rune-poc, macOS only). It never replaces
# Milagre.app or Milagre Rust.app: the name, the bundle id and the URL scheme are its own.
#
#   scripts/bundle-macos.sh [--install] [--launch] [--live] [--out DIR] [--scheme NAME]
#
# Builds a release binary from a clean `git archive` of HEAD (uncommitted changes are never in the bundle), writes the
# .app and signs it ad hoc. --install puts it in ~/Applications through Rune's scripts/mac-app (an atomic swap that
# rolls back when the new build doesn't reach its first frame), relaunching a running copy; --launch also opens it.
#
# --out DIR      where the .app is written (default: /tmp/milagre-rune-bundle)
# --live         read the daemon instead of the fixture (the bundle then follows MILAGRE_RUNE_SOURCE and
#                MILAGRE_RUNE_PROFILE like a `--features live` build)
# --scheme NAME  the URL scheme the bundle claims (default: milagre-rune; `milagre` would take Milagre's links)
# Env: CARGO_TARGET_DIR  build cache (default: ~/.cache/milagre-rune-bundle/target)
#      RUNE_SRC          a Rune checkout for scripts/mac-app (default: the one Cargo fetched)
set -euo pipefail

BUNDLE_ID="com.milagre.rune-poc"
APP_NAME="Milagre Rune"
EXEC_NAME="milagre-rune"

install=0
launch=0
out="/tmp/milagre-rune-bundle"
scheme="milagre-rune"
features="cef"
while [ $# -gt 0 ]; do
  case "$1" in
    --install) install=1 ;;
    --launch) install=1; launch=1 ;;
    --out) shift; out="${1:?--out needs a directory}" ;;
    --live) features="cef,live" ;;
    --scheme) shift; scheme="${1:?--scheme needs a name}" ;;
    -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done

[ "$(uname -s)" = "Darwin" ] || { echo "bundle-macos.sh runs on macOS only" >&2; exit 1; }
case "$scheme" in
  [a-z]*) ;;
  *) echo "--scheme must start with a lowercase letter" >&2; exit 2 ;;
esac

crate="$(cd "$(dirname "$0")/.." && pwd)"
sha="$(git -C "$crate" rev-parse --short=8 HEAD)"
if [ -n "$(git -C "$crate" status --porcelain -- "$crate" 2>/dev/null)" ]; then
  echo "note: uncommitted changes in the crate are NOT in the bundle (building HEAD $sha)" >&2
fi

work="$(mktemp -d "${TMPDIR:-/tmp}/milagre-rune-pack.XXXXXX")"
trap 'rm -rf "$work"' EXIT
src="$work/rust-rune"
client="$work/rust-daemon-client"
mkdir -p "$src" "$client"
echo "==> archiving HEAD $sha"
git -C "$crate" archive HEAD -- . | tar -x -C "$src"
git -C "$crate/../rust-daemon-client" archive HEAD -- . | tar -x -C "$client"
[ -f "$src/Cargo.toml" ] || { echo "git archive of HEAD is empty" >&2; exit 1; }

version="$(sed -n 's/^version = "\(.*\)"$/\1/p' "$src/Cargo.toml" | head -1)"
[ -n "$version" ] || { echo "no version in Cargo.toml" >&2; exit 1; }

export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$HOME/.cache/milagre-rune-bundle/target}"
export MILAGRE_RUNE_SHA="$sha"
echo "==> cargo build --release (target $CARGO_TARGET_DIR)"
(cd "$src" && cargo build --release --locked --features "$features" --bin "$EXEC_NAME" --bin "$EXEC_NAME-cef-helper")
binary="$CARGO_TARGET_DIR/release/$EXEC_NAME"
[ -x "$binary" ] || { echo "build produced no $binary" >&2; exit 1; }

mkdir -p "$out"
app="$out/$APP_NAME.app"
echo "==> writing $app ($version, $sha, scheme $scheme)"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "$binary" "$app/Contents/MacOS/$EXEC_NAME"
cp "$src/packaging/icon.icns" "$app/Contents/Resources/icon.icns"
sed -e "s/@VERSION@/$version/" -e "s/@SHA@/$sha/" -e "s/@BUNDLE_ID@/$BUNDLE_ID/g" -e "s/@SCHEME@/$scheme/" \
  "$src/packaging/Info.plist.in" > "$app/Contents/Info.plist"
plutil -lint "$app/Contents/Info.plist" >/dev/null
printf 'APPL????' > "$app/Contents/PkgInfo"
echo "==> adding Chromium (CEF) for the Browser panel"
"$src/scripts/cef-macos.sh" assemble "$app" "$CARGO_TARGET_DIR/release/$EXEC_NAME-cef-helper"

echo "==> ad-hoc signing"
codesign --force --deep --entitlements "$src/packaging/entitlements.plist" -s - "$app"
codesign --verify --deep --strict "$app"
echo "==> $(du -sh "$app" | cut -f1) bundle, $(du -sh "$app/Contents/MacOS/$EXEC_NAME" | cut -f1) binary"

if [ "$install" = 1 ]; then
  rune_src="${RUNE_SRC:-}"
  if [ -z "$rune_src" ]; then
    manifest="$(cd "$src" && cargo metadata --format-version 1 --locked 2>/dev/null |
      python3 -c 'import json,sys; print(next(p["manifest_path"] for p in json.load(sys.stdin)["packages"] if p["name"] == "rune"))' || true)"
    [ -n "$manifest" ] && rune_src="$(cd "$(dirname "$manifest")/../.." && pwd)"
  fi
  dest="$HOME/Applications/$APP_NAME.app"
  if [ -n "$rune_src" ] && [ -x "$rune_src/scripts/mac-app" ]; then
    relaunch=(--only-relaunch)
    [ "$launch" = 1 ] && relaunch=()
    echo "==> installing $dest with $rune_src/scripts/mac-app"
    "$rune_src/scripts/mac-app" --name "$APP_NAME" --id "$BUNDLE_ID" --exe "$EXEC_NAME" --bundle "$app" ${relaunch[@]+"${relaunch[@]}"}
  else
    echo "==> no Rune checkout with scripts/mac-app; copying instead"
    running() { osascript -e "application id \"$BUNDLE_ID\" is running" 2>/dev/null | grep -q true; }
    if running; then
      osascript -e "tell application id \"$BUNDLE_ID\" to quit" >/dev/null 2>&1 || true
      for _ in $(seq 1 50); do running || break; sleep 0.2; done
      if running; then echo "still running after 10 s; quit it and retry" >&2; exit 1; fi
    fi
    mkdir -p "$HOME/Applications"
    rm -rf "${dest:?}"
    ditto "$app" "$dest"
    [ "$launch" = 1 ] && open "$dest"
  fi
  echo "==> installed $dest"
fi
echo "done: $app"
