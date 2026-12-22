#!/usr/bin/env bash
# Assembles the five files the package-room walking page needs on a static host.
#
# The page lives in the extension as docs/audit/walk.html, but a phone cannot
# open a chrome-extension:// address, so it has to be served over https too.
# Nothing about any building is in these files: the floors, the unit ranges,
# the section names and the expected counts all travel in the link fragment,
# which a browser never sends to the server.
#
#   ./tools/build-walk-host.sh [outdir]
#
# Default outdir is build/walk-host. Copy its contents to the host so the page
# answers at the address set as WALK_URL in src/config/franklin-helper.js.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
src="$here/docs/audit"
out="${1:-$here/build/walk-host}"

rm -rf "$out"
mkdir -p "$out/vendor"

# walk.html becomes index.html so the folder answers at its own address with
# no file name on the end.
cp "$src/walk.html"                  "$out/index.html"
cp "$src/payload.js"                 "$out/payload.js"
cp "$src/couriers.js"                "$out/couriers.js"
cp "$src/qr.js"                      "$out/qr.js"
cp "$src/vendor/qrcode-generator.js" "$out/vendor/qrcode-generator.js"

# qr.js can also decode a QR, which pulls in vendor/jsqr.js, but only through a
# dynamic import that the walking page never reaches: it draws codes, it never
# reads them. Leaving jsqr out keeps the upload small; nothing 404s.

cat > "$out/README.txt" <<'TXT'
The package room walking page
=============================

Five files. Put them on any static host, keeping the vendor/ folder, so that
index.html answers at the address you want, then set that address as WALK_URL
in src/config/franklin-helper.js in the extension and reload the extension.

  index.html                    the page itself
  payload.js                    reads the link, writes the result code
  couriers.js                   the carrier list and the matching rule
  qr.js                         draws the result QR code
  vendor/qrcode-generator.js    the QR encoder (MIT, Kazuhiko Arase)

What is NOT in here
-------------------

Anything about any building. No floors, no unit numbers, no section names, no
package counts, no resident names. All of that arrives in the "#" part of the
link, which browsers never send to a server. The host sees four static files
being fetched and nothing else, every night, whoever walks it.

The page also stores progress in the phone's own localStorage so a dropped
connection or a locked screen does not lose the walk. That never leaves the
phone either.
TXT

# Deploy config for Firebase Hosting, written beside the folder rather than
# inside it, so what gets uploaded stays four files and a README. Only used
# if the page goes up as its own Hosting site; harmless otherwise.
parent="$(dirname "$out")"
leaf="$(basename "$out")"
cat > "$parent/firebase.json" <<JSON
{
  "hosting": {
    "site": "ora-walk",
    "public": "$leaf",
    "ignore": ["firebase.json", "**/.*", "**/README.txt"]
  }
}
JSON
cat > "$parent/.firebaserc" <<JSON
{
  "projects": {
    "default": "entrix-30a48"
  }
}
JSON

files=$(cd "$out" && find . -type f | sort | sed 's|^\./||')
echo "Built $out"
echo "$files" | sed 's/^/  /'
echo "Deploy config beside it: firebase.json, .firebaserc"
