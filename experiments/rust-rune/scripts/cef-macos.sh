#!/usr/bin/env bash
# Chromium (CEF) for the Rune port's Browser panel, macOS only.
#
#   scripts/cef-macos.sh run [-- APP ARGS]    debug build with --features cef, a dev bundle, then its binary in the
#                                            foreground (env such as MILAGRE_RUNE_SOURCE passes through)
#   scripts/cef-macos.sh assemble APP HELPER  copies the framework into APP and makes its five helper apps from the
#                                            HELPER binary (scripts/bundle-macos.sh calls this)
#   scripts/cef-macos.sh dir                  prints the CEF distribution the build uses
#
# Chromium loads only from a bundle: Contents/Frameworks/Chromium Embedded Framework.framework, and beside it
# "milagre-rune Helper.app", "… Helper (GPU).app", "(Renderer)", "(Plugin)" and "(Alerts)", each running
# milagre-rune-cef-helper. The build downloads CEF once into CEF_PATH (default ~/.cache/milagre-rune-cef; the
# cef-dll-sys build script reads the same variable).
# Env: CARGO_TARGET_DIR  build cache (default: target)
#      CEF_PATH          where the CEF distribution is kept
set -euo pipefail

EXEC_NAME="milagre-rune"
HELPER_BIN="milagre-rune-cef-helper"
APP_NAME="Milagre Rune"
BUNDLE_ID="com.milagre.rune-poc"
FRAMEWORK="Chromium Embedded Framework.framework"

[ "$(uname -s)" = "Darwin" ] || { echo "cef-macos.sh runs on macOS only" >&2; exit 1; }
crate="$(cd "$(dirname "$0")/.." && pwd)"
export CEF_PATH="${CEF_PATH:-$HOME/.cache/milagre-rune-cef}"

cef_dir() {
  local found
  found="$(find "$CEF_PATH" -maxdepth 3 -type d -name "$FRAMEWORK" -print -quit 2>/dev/null || true)"
  [ -n "$found" ] || { echo "no $FRAMEWORK under $CEF_PATH; build with --features cef first" >&2; exit 1; }
  dirname "$found"
}

helper_plist() {
  local name="$1" id="$2"
  cat <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleExecutable</key>
	<string>$name</string>
	<key>CFBundleIdentifier</key>
	<string>$id</string>
	<key>CFBundleName</key>
	<string>$name</string>
	<key>CFBundlePackageType</key>
	<string>APPL</string>
	<key>CFBundleInfoDictionaryVersion</key>
	<string>6.0</string>
	<key>LSUIElement</key>
	<string>1</string>
	<key>LSMinimumSystemVersion</key>
	<string>13.0</string>
	<key>NSSupportsAutomaticGraphicsSwitching</key>
	<true/>
</dict>
</plist>
PLIST
}

assemble() {
  local app="$1" helper="$2" dist frameworks
  [ -d "$app/Contents/MacOS" ] || { echo "$app is not an app bundle" >&2; exit 1; }
  [ -x "$helper" ] || { echo "no helper binary at $helper" >&2; exit 1; }
  dist="$(cef_dir)"
  frameworks="$app/Contents/Frameworks"
  mkdir -p "$frameworks" "$app/Contents/Resources"
  rm -rf "${frameworks:?}/$FRAMEWORK"
  ditto "$dist/$FRAMEWORK" "$frameworks/$FRAMEWORK"
  cp "$dist/CREDITS.html" "$app/Contents/Resources/chromium-credits.html"
  cp "$crate/packaging/cef-LICENSE.txt" "$app/Contents/Resources/cef-LICENSE.txt"
  local base="$(defaults read "$app/Contents/Info.plist" CFBundleIdentifier 2>/dev/null || echo "$BUNDLE_ID")"
  for kind in "" " (GPU)" " (Renderer)" " (Plugin)" " (Alerts)"; do
    local name="$EXEC_NAME Helper$kind" suffix
    suffix="$(printf '%s' "$kind" | tr -d ' ()' | tr '[:upper:]' '[:lower:]')"
    local dir="$frameworks/$name.app/Contents"
    rm -rf "$frameworks/$name.app"
    mkdir -p "$dir/MacOS"
    cp "$helper" "$dir/MacOS/$name"
    helper_plist "$name" "$base.helper${suffix:+.$suffix}" > "$dir/Info.plist"
    printf 'APPL????' > "$dir/PkgInfo"
  done
}

case "${1:-}" in
  dir)
    cef_dir
    ;;
  assemble)
    assemble "${2:?assemble APP HELPER}" "${3:?assemble APP HELPER}"
    ;;
  run)
    shift
    [ "${1:-}" = "--" ] && shift
    export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$crate/target}"
    (cd "$crate" && cargo build --features cef --bin "$EXEC_NAME" --bin "$HELPER_BIN")
    out="$CARGO_TARGET_DIR/debug"
    app="$out/cef-dev/$APP_NAME.app"
    mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
    cp "$out/$EXEC_NAME" "$app/Contents/MacOS/$EXEC_NAME"
    cp "$crate/packaging/icon.icns" "$app/Contents/Resources/icon.icns"
    sed -e "s/@VERSION@/0.0.1/" -e "s/@SHA@/dev/" -e "s/@BUNDLE_ID@/$BUNDLE_ID.dev/g" -e "s/@SCHEME@/milagre-rune-dev/" \
      "$crate/packaging/Info.plist.in" > "$app/Contents/Info.plist"
    if [ ! -d "$app/Contents/Frameworks/$FRAMEWORK" ] || [ "$out/$HELPER_BIN" -nt "$app/Contents/Frameworks/$EXEC_NAME Helper.app" ]; then
      assemble "$app" "$out/$HELPER_BIN"
    fi
    codesign --force --deep -s - "$app" >/dev/null 2>&1
    exec "$app/Contents/MacOS/$EXEC_NAME" "$@"
    ;;
  *)
    sed -n '2,15p' "$0"
    exit 2
    ;;
esac
