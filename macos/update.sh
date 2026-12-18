#!/bin/bash
set -euo pipefail
image="$1"
app_path="$2"
expected="$3"
version="${4:?缺少目标版本号}"
parent="$(dirname "$app_path")"
destination="$app_path"
if [[ "$app_path" == */*" Studio Agent.app" ]]; then
  destination="$parent/VidBricks.app"
  if [[ -e "$destination" || -L "$destination" ]]; then
    echo "目标应用已存在，未覆盖 ${destination}。" >&2
    exit 1
  fi
fi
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
  case "$image" in */VidBricks-????????-????-????-????-????????????.dmg) /bin/rm -f "$image";; esac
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
  [[ -d "$1" && ! -L "$1" && "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$1/Contents/Info.plist")" == com.vidbricks.app ]]
}
# Installed releases used the historical bundle identifier. Only the incoming
# application must use the current identifier. Keep both matches exact.
legacy_id="com.re""motionstudioagent.app"
check_identity "$app_path" || [[ -d "$app_path" && ! -L "$app_path" && "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app_path/Contents/Info.plist")" == "$legacy_id" ]] || { echo '原应用路径或标识不符。' >&2; exit 1; }
stage="$(mktemp -d "$parent/.vidbricks-update.XXXXXX")"
next="$stage/VidBricks.app"
/usr/bin/hdiutil attach "$image" -nobrowse -quiet -mountpoint "$mount"
mounted=1
source_app="$mount/VidBricks.app"
check_identity "$source_app"
[[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$source_app/Contents/Info.plist")" == "$version" ]] || {
  echo '安装包版本与发布版本不符，未安装。' >&2
  exit 1
}
/usr/bin/ditto "$source_app" "$next"
check_identity "$next"
/usr/bin/codesign --verify --deep --strict "$next"
executable=$(/usr/libexec/PlistBuddy -c "Print :CFBundleExecutable" "$app_path/Contents/Info.plist")
while /bin/ps -axo comm= | /usr/bin/grep -Fx "$app_path/Contents/MacOS/$executable" >/dev/null; do sleep 1; done
# Stage on the destination volume. Neither the old nor the new application
# can be partially copied at the installed path.
[[ ! -e "$backup" && ! -L "$backup" ]]
/bin/mv "$app_path" "$backup"
moved=1
[[ ! -e "$destination" && ! -L "$destination" ]]
/bin/mv "$next" "$destination"
if ! /usr/bin/codesign --verify --deep --strict "$destination"; then
  /bin/mv "$destination" "$next"
  echo '更新安装失败，正在恢复原应用。' >&2
  exit 1
fi
installed=1
/bin/rm -rf "$backup"
if [[ "${VIDBRICKS_UPDATE_NO_LAUNCH:-}" != 1 ]]; then /usr/bin/open "$destination"; fi
