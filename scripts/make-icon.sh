#!/bin/sh
# Rebuilds desktop/resources/icon.icns from desktop/resources/icon.svg.
# Needs Google Chrome (to draw the SVG) and the macOS tools sips and iconutil.
set -eu
cd "$(dirname "$0")/../desktop/resources"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
chrome="${CHROME_PATH:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"

printf '<!doctype html><html><head><style>html,body{margin:0;background:transparent}svg{display:block}</style></head><body>%s</body></html>' "$(cat icon.svg)" > "$work/icon.html"
"$chrome" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
  --default-background-color=00000000 --window-size=1024,1024 \
  --screenshot="$work/icon-1024.png" "file://$work/icon.html" >/dev/null 2>&1

mkdir "$work/icon.iconset"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" "$work/icon-1024.png" --out "$work/icon.iconset/icon_${size}x${size}.png" >/dev/null
  double=$((size * 2))
  sips -z "$double" "$double" "$work/icon-1024.png" --out "$work/icon.iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$work/icon.iconset" -o icon.icns
cp "$work/icon-1024.png" icon.png
echo "wrote $(pwd)/icon.icns and icon.png"
