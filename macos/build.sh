#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(node -p 'require("./package.json").version')
archive="$PWD/releases/remotion-studio-agent-$version.tgz"
node scripts/build-icons.mjs
app="${1:-$PWD/releases/Remotion Studio Agent.app}"
if [[ -e "$app" ]]; then echo '目标已存在，请选择新路径。' >&2; exit 1; fi
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
base="$stage/Remotion Studio Agent.app/Contents"
r="$base/Resources"
mkdir -p "$base/MacOS" "$r/runtime" "$r/agent"
swiftc -parse-as-library -O -swift-version 5 -target arm64-apple-macosx13.0 macos/Studio.swift -o "$base/MacOS/StudioAgent"
cp macos/Info.plist "$base/Info.plist"
cp macos/AppIcon.icns "$r/AppIcon.icns"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $version" "$base/Info.plist"
cp macos/workspace.mjs "$r/"
cp "$archive" "$r/agent.tgz"
cp "$(node -p 'process.execPath')" "$r/runtime/node"
cp -R "$(npm root -g)/npm" "$r/npm"
ln -s ../npm/bin/npm-cli.js "$r/runtime/npm"
ln -s ../npm/bin/npx-cli.js "$r/runtime/npx"
tar -xzf "$archive" --strip-components=1 -C "$r/agent"
cp package-lock.json "$r/agent/"
(cd "$r/agent" && npm ci --omit=dev --ignore-scripts --prefer-offline --no-audit --no-fund)
swiftc -swift-version 5 -O -target arm64-apple-macosx13.0 scripts/render/encode.swift -o "$r/agent/scripts/render/encode-stream"
cp macos/Pi.command macos/studio-agent "$r/"
cp macos/update.sh "$r/update-macos.sh"
chmod +x "$r/Pi.command" "$r/studio-agent" "$r/update-macos.sh"
"$r/runtime/node" "$r/agent/bin.mjs" init "$r/standard" --package "$r/agent.tgz"
(cd "$r/standard" && npm ci --ignore-scripts --prefer-offline --no-audit --no-fund)
cp "$r/agent/scripts/render/encode-stream" "$r/standard/node_modules/remotion-studio-agent/scripts/render/"
test ! -d "$r/standard/node_modules/@earendil-works/pi-coding-agent"
plutil -lint "$base/Info.plist"
# Free local ad-hoc signature. This verifies bundle integrity but does not satisfy Gatekeeper notarization.
codesign --force --deep --sign - "$stage/Remotion Studio Agent.app"
codesign --verify --deep --strict "$stage/Remotion Studio Agent.app"
mv "$stage/Remotion Studio Agent.app" "$app"
