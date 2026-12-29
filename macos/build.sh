#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(node -p 'require("./package.json").version')
archive="${2:-$PWD/releases/vidbricks-$version.tgz}"
app="${1:-$PWD/releases/VidBricks.app}"
if [[ -e "$app" ]]; then echo '目标已存在，请选择新路径。' >&2; exit 1; fi
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
base="$stage/VidBricks.app/Contents"
r="$base/Resources"
swift_cache="$stage/swift-module-cache"
mkdir -p "$base/MacOS" "$r/runtime" "$r/agent" "$swift_cache"
swiftc -Xcc -fmodules-cache-path="$swift_cache" -parse-as-library -O -swift-version 5 -target arm64-apple-macosx13.0 macos/Studio.swift macos/EditorFocus.swift -o "$base/MacOS/VidBricks"
cp macos/Info.plist "$base/Info.plist"
cp macos/AppIcon.icns "$r/AppIcon.icns"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $version" "$base/Info.plist"
cp macos/workspace.mjs macos/project-cli.mjs "$r/"
cp "$archive" "$r/agent.tgz"
node scripts/desktop/distribution.mjs "$r" darwin-arm64
ln -s ../npm/bin/npm-cli.js "$r/runtime/npm"
ln -s ../npm/bin/npx-cli.js "$r/runtime/npx"
tar -xzf "$archive" --strip-components=1 -C "$r/agent"
tag=$(node scripts/desktop/test-package.mjs check "$r/agent/package.json")
if [[ -n "$tag" ]]; then
  /usr/libexec/PlistBuddy -c "Add :VidBricksTestTag string $tag" "$base/Info.plist"
fi
cp package-lock.json "$r/agent/"
(cd "$r/agent" && npm ci --omit=dev --ignore-scripts --prefer-offline --no-audit --no-fund)
swiftc -Xcc -fmodules-cache-path="$swift_cache" -swift-version 5 -O -target arm64-apple-macosx13.0 scripts/render/encode.swift -o "$r/agent/scripts/render/encode-stream"
cp macos/studio-agent "$r/"
cp macos/update.sh "$r/update-macos.sh"
chmod +x "$r/studio-agent" "$r/update-macos.sh"
"$r/runtime/node" "$r/agent/bin.mjs" init "$r/standard" --package "$r/agent.tgz"
(cd "$r/standard" && npm ci --ignore-scripts --prefer-offline --no-audit --no-fund)
cp "$r/agent/scripts/render/encode-stream" "$r/standard/node_modules/vidbricks/scripts/render/"
test ! -d "$r/standard/node_modules/@earendil-works/pi-coding-agent"
node scripts/desktop/notices.mjs "$r" darwin-arm64
plutil -lint "$base/Info.plist"
# Free local ad-hoc signature. This verifies bundle integrity but does not satisfy Gatekeeper notarization.
codesign --force --deep --sign - "$stage/VidBricks.app"
codesign --verify --deep --strict "$stage/VidBricks.app"
mv "$stage/VidBricks.app" "$app"
