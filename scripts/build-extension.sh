#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
./node_modules/.bin/tsc --strict --target ES2022 --module ES2022 --types chrome --outDir dist extension/src/background.ts extension/src/setup.ts extension/src/preview.ts
cp extension/manifest.json extension/setup.html extension/preview.html dist/
cp branding/icon-16.png branding/icon-32.png branding/icon-48.png branding/icon-128.png \
  branding/logo-light.svg branding/logo-dark.svg dist/
