#!/usr/bin/env bash
# Copies the site into the app's assets, so the APK carries the timetable.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
dest="$root/android/app/src/main/assets/site"
rm -rf "$dest"
mkdir -p "$dest/data" "$dest/vendor"
cp "$root/index.html" "$root/about.html" "$root/404.html" "$dest/"
cp "$root"/merge.js "$root"/locate.js "$root"/fromto.js "$dest/"
cp "$root/vendor/leaflet.js" "$root/vendor/leaflet.css" "$dest/vendor/"
cp "$root/data/index.json" "$root/data/manifest.json" "$root/data/ft.json" "$dest/data/"
cp -r "$root/data/p" "$dest/data/p"
python3 "$root/android/patch-site.py" "$dest/index.html"
echo "staged $(find "$dest" -type f | wc -l) files, $(du -sh "$dest" | cut -f1)"
