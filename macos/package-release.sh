#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(node -p 'require("./package.json").version')
out="${VIDBRICKS_OUTPUT:-$PWD/releases}"
mkdir -p "$out"
out=$(cd "$out" && pwd)
npm pack --silent --ignore-scripts --pack-destination "$out"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
app="$stage/Remotion Studio Agent.app"
bash macos/build.sh "$app" "$out/remotion-studio-agent-$version.tgz"
/usr/bin/ditto -c -k --keepParent "$app" "$out/Remotion-Studio-Agent-$version-mac-arm64.zip"
ln -s /Applications "$stage/Applications"
hdiutil create -volname "VidBricks $version" -srcfolder "$stage" -ov -format UDZO "$out/Remotion-Studio-Agent-$version-mac-arm64.dmg"
