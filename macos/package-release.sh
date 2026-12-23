#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(node -p 'require("./package.json").version')
out="${VIDBRICKS_OUTPUT:-$PWD/releases}"
mkdir -p "$out"
out=$(cd "$out" && pwd)
npm pack --silent --ignore-scripts --pack-destination "$out"
node scripts/desktop/test-package.mjs stamp "$out/vidbricks-$version.tgz"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
app="$stage/VidBricks.app"
bash macos/build.sh "$app" "$out/vidbricks-$version.tgz"
/usr/bin/ditto -c -k --keepParent "$app" "$out/VidBricks-$version-mac-arm64.zip"
ln -s /Applications "$stage/Applications"
hdiutil create -volname "VidBricks $version" -srcfolder "$stage" -ov -format UDZO "$out/VidBricks-$version-mac-arm64.dmg"
