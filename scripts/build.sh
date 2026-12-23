#!/bin/sh
# Packs app/ into dist/TizenTubeButton.wgt. A .wgt is a zip; Apps2Samsung signs it when installing.
set -e
cd "$(dirname "$0")/.."
mkdir -p dist
rm -f dist/TizenTubeButton.wgt
cd app
zip -X -q ../dist/TizenTubeButton.wgt config.xml index.html icon.png service/index.js
echo "dist/TizenTubeButton.wgt"
