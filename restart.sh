#!/usr/bin/env bash
# 重启 dsh web 并等它就绪。用法：bash restart.sh
set -euo pipefail

# 防自杀加固：本脚本会 TERM 宿主 dsh web，宿主退出可能连带清理同会话的调用链进程。
# 若自己不是会话组长，用 setsid 脱离宿主会话重执自身；--wait 透传输出与退出码，调用方用法不变。
SESS="$(ps -o sess= -p $$ 2>/dev/null | tr -d '[:space:]' || true)"
if [ -n "$SESS" ] && [ "$SESS" != "$$" ]; then
  exec setsid --wait bash "${BASH_SOURCE[0]}" "$@"
fi

export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
. "$NVM_DIR/nvm.sh" >/dev/null 2>&1
nvm use 26.14.0 >/dev/null 2>&1

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
node --check "$SRC/index.js"
node --check "$SRC/client.js"
node --check "$SRC/i18n.js"
echo "语法检查通过"

SELF=$$
MYPID=$PPID
TARGET=""
for d in /proc/[0-9]*; do
  p=${d#/proc/}
  if [ "$p" = "$SELF" ] || [ "$p" = "$MYPID" ]; then continue; fi
  c=$(cat "$d/comm" 2>/dev/null || true)
  if [[ "$c" != node* ]]; then continue; fi
  if ! tr '\0' ' ' < "$d/cmdline" 2>/dev/null | grep -qE '(dsh|npx)[^ ]* web( |$)'; then continue; fi
  TARGET=$p
done

LOG="/tmp/dsh-web-mp-$(date +%Y%m%d-%H%M%S).log"
if [ -n "$TARGET" ]; then
  echo "停止 PID=$TARGET"
  kill -TERM "$TARGET"
  for i in $(seq 1 25); do
    if ! kill -0 "$TARGET" 2>/dev/null; then echo "已退出（${i}s）"; break; fi
    sleep 1
  done
  if kill -0 "$TARGET" 2>/dev/null; then echo "ABORT: 未退出"; exit 1; fi
else
  echo "没有正在运行的 dsh web，直接启动"
fi

cd "${DSH_WEB_CWD:-$PWD}"
setsid nohup /usr/local/bin/dsh-web >"$LOG" 2>&1 </dev/null &
echo "$!" >/tmp/dsh-web-mode.pid
echo "$LOG" >/tmp/dsh-web-mode.logpath

for i in $(seq 1 90); do
  sleep 2
  if ss -ltn '( sport = :3081 )' 2>/dev/null | grep -q LISTEN \
     && grep -qE 'http://127\.0\.0\.1:3081/\?token=' "$LOG" 2>/dev/null; then
    echo "就绪（${i}×2s）"
    break
  fi
  if ! kill -0 "$(cat /tmp/dsh-web-mode.pid)" 2>/dev/null; then echo "ABORT: 启动器退出"; cat "$LOG"; exit 1; fi
done

sleep 2
cat "$LOG"
echo "TOKEN=$(grep -aoE 'token=[A-Za-z0-9_-]+' "$LOG" | tail -1 | cut -d= -f2)"
