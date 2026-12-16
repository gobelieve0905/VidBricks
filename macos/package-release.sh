#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(node -p 'require("./package.json").version')
mkdir -p releases
npm pack --silent --pack-destination releases
node scripts/build-icons.mjs
app="$PWD/releases/build-$version/Remotion Studio Agent.app"
mkdir -p "$(dirname "$app")"
bash macos/build.sh "$app"
/usr/bin/ditto -c -k --keepParent "$app" "releases/Remotion-Studio-Agent-$version-mac-arm64.zip"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
cp -R "$app" "$stage/Remotion Studio Agent.app"
ln -s /Applications "$stage/Applications"
hdiutil create -volname "Remotion Studio Agent $version" -srcfolder "$stage" -ov -format UDZO "releases/Remotion-Studio-Agent-$version-mac-arm64.dmg"
rm -rf "releases/build-$version"
