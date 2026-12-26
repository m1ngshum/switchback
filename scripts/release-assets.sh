#!/bin/sh
# Run after a fresh build. Fail if packaging omits or adds any runtime files.
set -eu
cd "$(dirname "$0")/.."
version=$(node -p 'require("./extension/manifest.json").version')
name=$(node -p 'require("./package.json").name')
node --input-type=module - "$version" "$name" <<'JS'
import assert from "node:assert/strict";
assert.match(process.argv[2], /^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){2}$/);
assert.match(process.argv[3], /^[a-z][a-z0-9-]+$/);
JS
mkdir -p .build
stage=$(mktemp -d "$PWD/.build/github.XXXXXX")
trap 'rm -rf "$stage"' EXIT
assets="$stage/assets"
mkdir "$assets"
archive="$assets/switchback-$version-extension.zip"
if test -f scripts/package-extension.sh; then
  sh scripts/package-extension.sh "$stage"
  mv "$stage/switchback.zip" "$archive"
else
  (cd dist && zip -q -MM -X "$archive" manifest.json background.js setup.html setup.js)
fi
unzip -tq "$archive"
unzip -Z1 "$archive" > "$stage/entries"
LC_ALL=C sort "$stage/entries" > "$stage/actual"
(cd dist && printf '%s\n' *) | LC_ALL=C sort > "$stage/expected"
diff -u "$stage/expected" "$stage/actual"
while IFS= read -r file; do
  case "$file" in
    manifest.json|*.js|*.html|*.png|*.svg) ;;
    *) echo "Unexpected extension file: $file" >&2; exit 1 ;;
  esac
  test -s "dist/$file" && test ! -L "dist/$file" || exit 1
  unzip -p "$archive" "$file" | cmp - "dist/$file"
done < "$stage/actual"
cmp extension/manifest.json dist/manifest.json
test -s dist/background.js
test -s dist/setup.html
test -s dist/setup.js

# npm sbom requires a version even for a private, unversioned package.
mkdir "$stage/$name"
cp package.json package-lock.json "$stage/$name/"
(
  cd "$stage/$name"
  npm version --ignore-scripts --no-git-tag-version "$version"
  npm sbom --package-lock-only --sbom-format=cyclonedx > "$assets/build.cdx.json"
)
(
  cd "$assets"
  shasum -a 256 ./*.zip build.cdx.json > SHA256SUMS
  shasum -a 256 -c SHA256SUMS
)
test ! -e .build/release
mv "$assets" .build/release
