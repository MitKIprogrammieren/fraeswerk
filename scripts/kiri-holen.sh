#!/usr/bin/env bash
# Holt den CAM-Kern Kiri:Moto (grid-apps, MIT-Lizenz) in einer festen Version,
# baut die nötigen Bibliotheken und legt sie nach public/lib und public/wasm.
# Läuft im GitHub-Workflow unter Linux; lokal genauso nutzbar.
set -euo pipefail

KIRI_REPO="https://github.com/GridSpace/grid-apps.git"
KIRI_STAND="d138275bbe9d4e4030d8cb8b2dcf66607da9295a"   # grid-apps 4.7.0

wurzel="$(cd "$(dirname "$0")/.." && pwd)"
arbeit="$wurzel/.kiri"

if [ ! -d "$arbeit/.git" ]; then
  git init -q "$arbeit"
  git -C "$arbeit" remote add origin "$KIRI_REPO"
fi
git -C "$arbeit" fetch -q --depth 1 origin "$KIRI_STAND"
git -C "$arbeit" checkout -q --force FETCH_HEAD

cd "$arbeit"
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm install --no-audit --no-fund --ignore-scripts
npm run webpack-ext
# erzeugt u. a. src/pack/kiri-devs.js (Geräteliste), die der Kern beim Start lädt
npm run webpack-src

rm -rf "$wurzel/public/lib" "$wurzel/public/wasm"
mkdir -p "$wurzel/public/lib" "$wurzel/public/wasm"
# Symlinks auflösen (einige Dateien zeigen in node_modules)
cp -rL src/. "$wurzel/public/lib/"
cp -rL src/wasm/. "$wurzel/public/wasm/"
mkdir -p "$wurzel/public/lib/kiri/wasm"
cp -rL src/wasm/. "$wurzel/public/lib/kiri/wasm/"
cp license.md "$wurzel/public/lib/KIRI-LIZENZ.md"
rm -rf "$wurzel/public/lib/dock" "$wurzel/public/lib/cli"

# Fräswerk-Ersatz für SharedArrayBuffer: Über http im Heimnetz ist die Seite nicht
# "cross-origin isolated", dann fehlt SharedArrayBuffer. Fräswerk rechnet dann ohne
# Hilfs-Threads, und normale ArrayBuffer reichen aus.
cat > "$wurzel/public/lib/sab-ersatz.js" <<'JS'
if (!self.SharedArrayBuffer) self.SharedArrayBuffer = ArrayBuffer;
JS
# Ohne Isolation nur ein Hilfs-Thread: mehrere würden Ergebnisse in geteilten Speicher schreiben.
# concurrent = 1 -> ein Hilfs-Thread, der Ergebnisse als Nachricht zurückgibt; Teile, die
# geteilten Speicher bräuchten, rechnet Kiri dann selbst im Worker (minions.running < 2).
worker="$wurzel/public/lib/kiri/run/worker.js"
sed -i 's/concurrent = Math.round(Math.max(4, /concurrent = self.crossOriginIsolated === false ? 1 : Math.round(Math.max(4, /' "$worker"
grep -q "crossOriginIsolated === false ? 1" "$worker" || { echo "Anpassung von worker.js fehlgeschlagen"; exit 1; }
for datei in kiri/run/worker.js kiri/run/minion.js; do
  ziel="$wurzel/public/lib/$datei"
  { echo "import '../../sab-ersatz.js';"; cat "$ziel"; } > "$ziel.neu" && mv "$ziel.neu" "$ziel"
done

echo "Kiri:Moto liegt jetzt in public/lib ($(du -sh "$wurzel/public/lib" | cut -f1))"
