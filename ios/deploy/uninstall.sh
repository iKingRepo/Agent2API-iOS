#!/bin/sh
# Agent2API iOS 卸载脚本
# 用法：sudo sh uninstall.sh          保留数据（/var/mobile/Library/Agent2API）
#       sudo sh uninstall.sh --purge  连数据一起删除
set -e

LABEL=com.ikingrepo.agent2api.ios
JB=/var/jb
DATA_DIR=/var/mobile/Library/Agent2API
LAUNCHCTL="$JB/usr/bin/launchctl"; [ -x "$LAUNCHCTL" ] || LAUNCHCTL=launchctl

if [ "$(id -u)" != "0" ]; then
  echo "需要 root 权限，请用：sudo sh \"$0\""
  exit 1
fi

echo "Agent2API: 停止守护"
"$LAUNCHCTL" bootout "system/$LABEL" 2>/dev/null || true
"$LAUNCHCTL" bootout "user/501/$LABEL" 2>/dev/null || true
sleep 0.3

echo "Agent2API: 删除程序文件"
rm -f "$JB/usr/bin/agent2api-server" "$JB/usr/bin/agent2api-server.bak"
rm -f "$JB/usr/bin/agent2api-bun" "$JB/usr/bin/agent2api-bun.bak"
rm -rf "$JB/usr/bin/ui" "$JB/usr/bin/ui.bak"
rm -rf "$JB/usr/share/agent2api-ios"
rm -f "$JB/Library/LaunchDaemons/$LABEL.plist" "$JB/Library/LaunchDaemons/$LABEL.plist.bak"
rm -f /var/mobile/Library/Agent2API/bin/bun /var/mobile/Library/Agent2API/bin/agent2api-bun-shim.mjs
rmdir /var/mobile/Library/Agent2API/bin 2>/dev/null || true

if [ "$1" = "--purge" ]; then
  echo "Agent2API: 删除数据目录 $DATA_DIR"
  rm -rf "$DATA_DIR"
else
  echo "Agent2API: 已保留数据目录 $DATA_DIR（加 --purge 可一并删除）"
fi

echo "Agent2API: 卸载完成"
