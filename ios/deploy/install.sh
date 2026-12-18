#!/bin/sh
# Agent2API iOS 本地移植安装 / 升级脚本（rootless / RootHide）
# 用法：sudo sh install.sh
set -e

SELF_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
PAYLOAD="$SELF_DIR/payload"
LABEL=com.ikingrepo.agent2api.ios
JB=/var/jb
DATA_DIR=/var/mobile/Library/Agent2API
BIN="$JB/usr/bin/agent2api-server"
UI="$JB/usr/bin/ui"
BUNSHIM="$JB/usr/bin/agent2api-bun"
SHARE_DIR="$JB/usr/share/agent2api-ios"
ENT="$SHARE_DIR/agent2api.ent"
SHIMJS="$SHARE_DIR/agent2api-bun-shim.mjs"
PLIST="$JB/Library/LaunchDaemons/$LABEL.plist"
LDID="$JB/usr/bin/ldid"; [ -x "$LDID" ] || LDID=ldid
LAUNCHCTL="$JB/usr/bin/launchctl"; [ -x "$LAUNCHCTL" ] || LAUNCHCTL=launchctl
PY="$JB/usr/bin/python3"; [ -x "$PY" ] || PY=python3

if [ "$(id -u)" != "0" ]; then
  echo "需要 root 权限，请用：sudo sh \"$0\""
  exit 1
fi

SRC_BIN="$PAYLOAD/var/jb/usr/bin/agent2api-server"
SRC_UI="$PAYLOAD/var/jb/usr/bin/ui"
SRC_BUN="$PAYLOAD/var/jb/usr/bin/agent2api-bun"
SRC_SHIM="$PAYLOAD/var/jb/usr/share/agent2api-ios/agent2api-bun-shim.mjs"
SRC_ENT="$PAYLOAD/var/jb/usr/share/agent2api-ios/agent2api.ent"
SRC_PLIST="$PAYLOAD/var/jb/Library/LaunchDaemons/$LABEL.plist"
for f in "$SRC_BIN" "$SRC_BUN" "$SRC_SHIM" "$SRC_ENT" "$SRC_PLIST"; do
  [ -f "$f" ] || { echo "安装包不完整，缺少：$f"; exit 1; }
done
[ -d "$SRC_UI" ] || { echo "安装包不完整，缺少 ui 目录"; exit 1; }

stop_daemon() {
  "$LAUNCHCTL" bootout "system/$LABEL" 2>/dev/null || true
  "$LAUNCHCTL" bootout "user/501/$LABEL" 2>/dev/null || true
  sleep 0.3
  if [ -x "$PY" ]; then
    "$PY" - <<'PYEOF' 2>/dev/null || true
import ctypes, os, signal, struct
TARGET = "usr/bin/agent2api-server"
libc = ctypes.CDLL("/usr/lib/libSystem.B.dylib")
libc.sysctl.argtypes = [ctypes.POINTER(ctypes.c_int), ctypes.c_uint, ctypes.c_void_p, ctypes.POINTER(ctypes.c_size_t), ctypes.c_void_p, ctypes.c_size_t]
def args_of(pid):
    am = ctypes.c_int(0); sz = ctypes.c_size_t(ctypes.sizeof(am))
    if libc.sysctl((ctypes.c_int*2)(1, 8), 2, ctypes.byref(am), ctypes.byref(sz), None, 0) != 0: return ()
    buf = ctypes.create_string_buffer(am.value); sz = ctypes.c_size_t(am.value)
    if libc.sysctl((ctypes.c_int*3)(1, 49, pid), 3, buf, ctypes.byref(sz), None, 0) != 0: return ()
    return [p.decode("utf-8","replace") for p in buf.raw[:sz.value][4:].split(b"\0") if p]
n = libc.proc_listpids(1, 0, None, 0)
buf = ctypes.create_string_buffer(max(n,4)*4)
r = libc.proc_listpids(1, 0, buf, ctypes.sizeof(buf))
for pid in struct.unpack("<%di" % (r//4), buf.raw[:r]):
    if pid <= 1 or pid == os.getpid(): continue
    try:
        a = args_of(pid)
        if a and TARGET in " ".join(a): os.kill(pid, signal.SIGKILL)
    except Exception: pass
PYEOF
  fi
  sleep 0.3
}

wait_health() {
  i=0
  while [ $i -lt 30 ]; do
    if [ -x "$PY" ]; then
      "$PY" - <<'PYEOF' && return 0
import socket, sys
s = socket.socket(); s.settimeout(0.4)
sys.exit(0 if s.connect_ex(("127.0.0.1", 3065)) == 0 else 1)
PYEOF
    else
      sleep 1; return 0
    fi
    i=$((i+1)); sleep 0.5
  done
  return 1
}

echo "Agent2API: 停止旧守护"
stop_daemon

echo "Agent2API: 备份旧版本"
HAD_BIN=0; HAD_UI=0; HAD_BUN=0; HAD_SHIM=0; HAD_ENT=0; HAD_PLIST=0
if [ -f "$BIN" ]; then rm -f "$BIN.bak"; mv "$BIN" "$BIN.bak"; HAD_BIN=1; fi
if [ -d "$UI" ]; then rm -rf "$UI.bak"; mv "$UI" "$UI.bak"; HAD_UI=1; fi
if [ -f "$BUNSHIM" ]; then cp -p "$BUNSHIM" "$BUNSHIM.bak"; HAD_BUN=1; fi
if [ -f "$SHIMJS" ]; then cp -p "$SHIMJS" "$SHIMJS.bak"; HAD_SHIM=1; fi
if [ -f "$ENT" ]; then cp -p "$ENT" "$ENT.bak"; HAD_ENT=1; fi
if [ -f "$PLIST" ]; then cp -p "$PLIST" "$PLIST.bak"; HAD_PLIST=1; fi

rollback() {
  echo "Agent2API: 安装失败，回滚旧版本..."
  stop_daemon
  rm -f "$BIN" "$BUNSHIM" "$SHIMJS" "$ENT" "$PLIST"
  rm -rf "$UI"
  if [ "$HAD_BIN" = 1 ]; then mv "$BIN.bak" "$BIN"; fi
  if [ "$HAD_UI" = 1 ]; then mv "$UI.bak" "$UI"; fi
  if [ "$HAD_BUN" = 1 ]; then cp -p "$BUNSHIM.bak" "$BUNSHIM"; fi
  if [ "$HAD_SHIM" = 1 ]; then cp -p "$SHIMJS.bak" "$SHIMJS"; fi
  if [ "$HAD_ENT" = 1 ]; then cp -p "$ENT.bak" "$ENT"; fi
  if [ "$HAD_PLIST" = 1 ]; then cp -p "$PLIST.bak" "$PLIST"; fi
  if [ -f "$PLIST" ]; then
    "$LAUNCHCTL" bootstrap system "$PLIST" 2>/dev/null || true
    sleep 0.5
    "$LAUNCHCTL" kickstart "system/$LABEL" 2>/dev/null || true
  fi
}

echo "Agent2API: 拷贝文件"
mkdir -p "$JB/usr/bin" "$SHARE_DIR" "$JB/Library/LaunchDaemons" "$DATA_DIR/bin"
cp "$SRC_BIN" "$BIN"
cp -R "$SRC_UI" "$UI"
cp "$SRC_BUN" "$BUNSHIM"
cp "$SRC_SHIM" "$SHIMJS"
cp "$SRC_ENT" "$ENT"
cp "$SRC_PLIST" "$PLIST"
if [ -f "$SELF_DIR/build-info.json" ]; then
  cp "$SELF_DIR/build-info.json" "$SHARE_DIR/build-info.json"
fi

echo "Agent2API: ldid 签名与权限"
chmod 755 "$BIN" "$BUNSHIM"
if ! "$LDID" -S"$ENT" "$BIN" >/dev/null 2>&1; then
  echo "Agent2API: ldid 签名失败（请先确认已安装 ldid）"
  rollback
  exit 1
fi
"$LDID" -S"$ENT" "$BUNSHIM" >/dev/null 2>&1 || true
chmod -R a+rX "$UI" 2>/dev/null || true

echo "Agent2API: 安装 Bun 兼容层"
"$BUNSHIM" --self-install "$DATA_DIR/bin" < "$SHIMJS" >/dev/null 2>&1 || echo "Agent2API: bun shim 安装失败（脚本插件可能不可用）"

echo "Agent2API: 启动守护"
"$LAUNCHCTL" bootstrap system "$PLIST" 2>/dev/null || true
sleep 0.5
"$LAUNCHCTL" kickstart "system/$LABEL" 2>/dev/null || "$LAUNCHCTL" kickstart "user/501/$LABEL" 2>/dev/null || true

if wait_health; then
  echo "Agent2API: 安装完成 → 面板 http://127.0.0.1:3065"
else
  echo "Agent2API: 端口 3065 未在 15 秒内就绪"
  rollback
  echo "Agent2API: 已回滚"
  exit 1
fi
