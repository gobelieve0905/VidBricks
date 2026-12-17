#!/bin/bash
# Run only against a freshly extracted, disposable copy of the previous release.
set -euo pipefail
cd "$(dirname "$0")/../.."
previous="$1"
image="$2"
target="$(mktemp -d)/应用 升级"
trap 'rm -rf "$(dirname "$target")"' EXIT
mkdir "$target"
/usr/bin/ditto -x -k "$previous" "$target"
app="$target/Remotion Studio Agent.app"
export VIDBRICKS_UPDATE_NO_LAUNCH=1
version(){ /usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Contents/Info.plist"; }
expected="$(node -p 'require("./package.json").version')"
before="$(version)"
old=$(/usr/bin/shasum -a 256 "$app/Contents/MacOS/StudioAgent")
digest=$(/usr/bin/shasum -a 256 "$image" | /usr/bin/awk '{print $1}')
if bash macos/update.sh "$image" "$app" rejected; then exit 1; fi
[[ "$(version)" == "$before" && "$old" == "$(/usr/bin/shasum -a 256 "$app/Contents/MacOS/StudioAgent")" ]]
mkdir "$app.update-backup"
echo "previous" >"$app.update-backup/probe"
if bash macos/update.sh "$image" "$app" "$digest"; then exit 1; fi
[[ "$(cat "$app.update-backup/probe")" == previous && "$(version)" == "$before" ]]
mv "$app.update-backup" "$target/retained"
# Fault injection in a disposable test helper, after the old app has moved.
sed 's|^/bin/mv "$next" "$app_path"$|exit 79|' macos/update.sh > "$target/fail.sh"
code=0
bash "$target/fail.sh" "$image" "$app" "$digest" || code=$?
[[ $code == 79 && "$(version)" == "$before" && ! -e "$app.update-backup" ]]
[[ "$old" == "$(/usr/bin/shasum -a 256 "$app/Contents/MacOS/StudioAgent")" ]]
bash macos/update.sh "$image" "$app" "$digest"
/usr/bin/codesign --verify --deep --strict "$app"
[[ "$(version)" == "$expected" && ! -e "$app.update-backup" ]]
[[ ! -e "$app/Contents/Resources/standard/node_modules/@remotion" ]]
echo "PASS SHA-256 failure, retained backup, interrupted installation rollback, upgrade $before → $expected and post-install signature"
