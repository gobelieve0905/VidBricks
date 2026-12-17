#!/bin/bash
set -euo pipefail
image="$1"
app_path="$2"
expected="$3"
parent="$(dirname "$app_path")"
backup="${app_path}.update-backup"
mount="$(mktemp -d)"
stage=
mounted=0
moved=0
installed=0
cleanup(){
  if [[ $moved == 1 && $installed == 0 && ! -e "$app_path" && ! -L "$app_path" ]]; then
    /bin/mv "$backup" "$app_path" || echo "请从 ${backup} 恢复应用。" >&2
  fi
  if [[ $mounted == 1 ]]; then /usr/bin/hdiutil detach "$mount" -quiet >/dev/null 2>&1 || true; fi
  /bin/rmdir "$mount" 2>/dev/null || true
  if [[ -n "$stage" ]]; then /bin/rm -rf "$stage"; fi
  case "$image" in */Studio-????????-????-????-????-????????????.dmg) /bin/rm -f "$image";; esac
}
trap cleanup EXIT
actual=$(/usr/bin/shasum -a 256 "$image" | /usr/bin/awk '{print $1}')
[[ "$actual" == "$expected" ]] || { echo '更新包校验失败，未安装。' >&2; exit 1; }
if [[ ! -w "$parent" ]]; then
  echo '没有权限覆盖应用。请将应用安装到用户 Applications 文件夹后重试。' >&2
  exit 1
fi
if [[ -e "$backup" || -L "$backup" ]]; then
  echo "已保留上次更新的备份 ${backup}，请先确认恢复情况。" >&2
  exit 1
fi
check_identity(){
  [[ -d "$1" && ! -L "$1" && "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$1/Contents/Info.plist")" == com.remotionstudioagent.app ]]
}
check_identity "$app_path" || { echo '原应用路径或标识不符。' >&2; exit 1; }
stage="$(mktemp -d "$parent/.vidbricks-update.XXXXXX")"
next="$stage/Remotion Studio Agent.app"
/usr/bin/hdiutil attach "$image" -nobrowse -quiet -mountpoint "$mount"
mounted=1
/usr/bin/ditto "$mount/Remotion Studio Agent.app" "$next"
check_identity "$next"
/usr/bin/codesign --verify --deep --strict "$next"
while /bin/ps -axo comm= | /usr/bin/grep -Fx "$app_path/Contents/MacOS/StudioAgent" >/dev/null; do sleep 1; done
# Stage on the destination volume. Neither the old nor the new application
# can be partially copied at the installed path.
[[ ! -e "$backup" && ! -L "$backup" ]]
/bin/mv "$app_path" "$backup"
moved=1
/bin/mv "$next" "$app_path"
if ! /usr/bin/codesign --verify --deep --strict "$app_path"; then
  /bin/mv "$app_path" "$next"
  echo '更新安装失败，正在恢复原应用。' >&2
  exit 1
fi
installed=1
/bin/rm -rf "$backup"
if [[ "${VIDBRICKS_UPDATE_NO_LAUNCH:-}" != 1 ]]; then /usr/bin/open "$app_path"; fi
