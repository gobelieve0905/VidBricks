#!/bin/bash
# Run only against a freshly extracted, disposable copy of the previous release.
set -euo pipefail
cd "$(dirname "$0")/../.."
previous="$1"
image="$2"
base="$(mktemp -d)"
target="$base/应用 升级"
trap 'rm -rf "$base"' EXIT
mkdir "$target"
/usr/bin/ditto -x -k "$previous" "$target"
app="$target/VidBricks.app"
if [[ ! -d "$app" ]]; then apps=("$target/"*" Studio Agent.app"); app="${apps[0]}"; fi
executable=$(/usr/libexec/PlistBuddy -c "Print :CFBundleExecutable" "$app/Contents/Info.plist")
export VIDBRICKS_UPDATE_NO_LAUNCH=1
version(){ /usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Contents/Info.plist"; }
expected="$(node -p 'require("./package.json").version')"
before="$(version)"
old=$(/usr/bin/shasum -a 256 "$app/Contents/MacOS/$executable")
digest=$(/usr/bin/shasum -a 256 "$image" | /usr/bin/awk '{print $1}')
if bash macos/update.sh "$image" "$app" rejected "$expected"; then exit 1; fi
[[ "$(version)" == "$before" && "$old" == "$(/usr/bin/shasum -a 256 "$app/Contents/MacOS/$executable")" ]]
mkdir "$app.update-backup"
echo "previous" >"$app.update-backup/probe"
if bash macos/update.sh "$image" "$app" "$digest" "$expected"; then exit 1; fi
[[ "$(cat "$app.update-backup/probe")" == previous && "$(version)" == "$before" ]]
mv "$app.update-backup" "$target/retained"
if bash macos/update.sh "$image" "$app" "$digest" 0.0.0 2>"$base/wrong-version.log"; then exit 1; fi
grep -F '安装包版本与发布版本不符' "$base/wrong-version.log"
[[ "$(version)" == "$before" && ! -e "$app.update-backup" ]]
# Fault injection in a disposable test helper, after the old app has moved.
sed 's|^/bin/mv "$next" "$destination"$|exit 79|' macos/update.sh > "$target/fail.sh"
code=0
bash "$target/fail.sh" "$image" "$app" "$digest" "$expected" || code=$?
[[ $code == 79 && "$(version)" == "$before" && ! -e "$app.update-backup" ]]
[[ "$old" == "$(/usr/bin/shasum -a 256 "$app/Contents/MacOS/$executable")" ]]
if [[ "$app" != "$target/VidBricks.app" ]]; then
  mkdir "$target/VidBricks.app"
  if bash macos/update.sh "$image" "$app" "$digest" "$expected" 2>"$base/conflict.log"; then exit 1; fi
  grep -F "目标应用已存在，未覆盖 $target/VidBricks.app" "$base/conflict.log"
  rmdir "$target/VidBricks.app"
fi
bash macos/update.sh "$image" "$app" "$digest" "$expected"
[[ ! -e "$app.update-backup" ]]
app="$target/VidBricks.app"
[[ -x "$app/Contents/MacOS/VidBricks" ]]
/usr/bin/codesign --verify --deep --strict "$app"
[[ "$(version)" == "$expected" && ! -e "$app.update-backup" ]]
node --input-type=module -e 'import {legacyEngine} from "./src/legacy-identity.mjs"; import fs from "node:fs"; if(fs.existsSync(process.argv[1]+"/@"+legacyEngine))process.exit(1)' "$app/Contents/Resources/standard/node_modules"
echo "PASS SHA-256 failure, retained backup, interrupted installation rollback, upgrade $before → $expected and post-install signature"
