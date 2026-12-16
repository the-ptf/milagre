#!/usr/bin/env bash
# Make "Milagre Rune.app"'s icon: the GPUI port's icon, hue-shifted to violet, as packaging/icon-source.png and
# packaging/icon.icns.
#
#   scripts/make-icon.sh [HUE_RADIANS]   (default 3.6)
set -euo pipefail

[ "$(uname -s)" = "Darwin" ] || { echo "make-icon.sh runs on macOS only" >&2; exit 1; }
crate="$(cd "$(dirname "$0")/.." && pwd)"
hue="${1:-3.6}"
source="$crate/../rust-gpui/packaging/icon-source.png"
[ -f "$source" ] || { echo "no $source" >&2; exit 1; }

work="$(mktemp -d "${TMPDIR:-/tmp}/milagre-rune-icon.XXXXXX")"
trap 'rm -rf "$work"' EXIT
swift "$crate/packaging/make-icon.swift" "$source" "$work/shifted.png" "$hue"
sips -z 1024 1024 "$work/shifted.png" --out "$crate/packaging/icon-source.png" >/dev/null

set_dir="$work/icon.iconset"
mkdir -p "$set_dir"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" "$crate/packaging/icon-source.png" --out "$set_dir/icon_${size}x${size}.png" >/dev/null
  double=$((size * 2))
  sips -z "$double" "$double" "$crate/packaging/icon-source.png" --out "$set_dir/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$set_dir" -o "$crate/packaging/icon.icns"
echo "wrote packaging/icon-source.png and packaging/icon.icns"
