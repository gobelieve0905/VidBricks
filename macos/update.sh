#!/bin/bash
set -euo pipefail
image="$1"
app_path="$2"
expected="$3"
mount="$(mktemp -d)"
stage="$(mktemp -d)"
backup="${app_path}.update-backup"
cleanup(){ hdiutil detach "$mount" -quiet >/dev/null 2>&1 || true; rm -rf "$mount" "$stage"; case "$image" in */Studio-????????-????-????-????-????????????.dmg) rm -f "$image";; esac; }
trap cleanup EXIT
actual=$(/usr/bin/shasum -a 256 "$image" | /usr/bin/awk '{print $1}')
[[ "$actual" == "$expected" ]] || { echo '更新包校验失败，未安装。' >&2; exit 1; }
hdiutil attach "$image" -nobrowse -quiet -mountpoint "$mount"
/usr/bin/ditto "$mount/Remotion Studio Agent.app" "$stage/Remotion Studio Agent.app"
/usr/bin/codesign --verify --deep --strict "$stage/Remotion Studio Agent.app"
if [[ ! -w "$(dirname "$app_path")" ]]; then
  echo '没有权限覆盖应用。请将应用安装到用户 Applications 文件夹后重试。' >&2
  exit 1
fi
while /usr/bin/pgrep -f "$app_path/Contents/MacOS/StudioAgent" >/dev/null 2>&1; do sleep 1; done
if [[ -e "$app_path" ]]; then
  rm -rf "$backup"
  /usr/bin/mv "$app_path" "$backup"
fi
if ! /usr/bin/ditto "$stage/Remotion Studio Agent.app" "$app_path"; then
  rm -rf "$app_path"
  if [[ -e "$backup" ]]; then /usr/bin/mv "$backup" "$app_path"; fi
  echo '更新安装失败，已恢复原应用。' >&2
  exit 1
fi
/usr/bin/codesign --verify --deep --strict "$app_path"
rm -rf "$backup"
/usr/bin/open "$app_path"
