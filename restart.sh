#!/usr/bin/env bash
# 重启 dsh web（固定目标端口 3081）并等它就绪。
# 用法（仅限外部独立终端或经验证的外部服务管理器）：bash restart.sh
# 严禁在 DSH 会话内调用：DSH 退出时会按 PPID 进程树/会话并集强杀托管子进程，setsid/nohup 均不能脱离该销毁。
set -euo pipefail

# 以下环境变量仅用于指定运行路径与超时参数（默认值即生产行为），便于在隔离环境用假进程表与桩命令测试。
PROC_ROOT="${RESTART_PROC_ROOT:-/proc}"
STATE_DIR="${RESTART_STATE_DIR:-/tmp}"
DSH_WEB_BIN="${RESTART_DSH_WEB_BIN:-/usr/local/bin/dsh-web}"
KILL_BIN="${RESTART_KILL_BIN:-kill}"
SS_BIN="${RESTART_SS_BIN:-ss}"
WORKDIR="${DSH_WEB_CWD:-$PWD}"
STOP_TRIES="${RESTART_STOP_TRIES:-25}"
STOP_INTERVAL="${RESTART_STOP_INTERVAL:-1}"
READY_TRIES="${RESTART_READY_TRIES:-90}"
READY_INTERVAL="${RESTART_READY_INTERVAL:-2}"
PORT=3081

[[ "$STOP_TRIES" =~ ^[1-9][0-9]*$ ]] || { echo "配置错误：RESTART_STOP_TRIES 必须是正整数" >&2; exit 2; }
[[ "$READY_TRIES" =~ ^[1-9][0-9]*$ ]] || { echo "配置错误：RESTART_READY_TRIES 必须是正整数" >&2; exit 2; }

refuse() {
  echo "REFUSE: $1" >&2
  echo "请在本机外部独立终端（非任何 DSH 会话）直接执行，或交由经验证独立于 DSH 的外部服务管理器执行。" >&2
  exit 2
}

preflight_fail() {
  echo "ABORT: $1（未发送任何停止信号）" >&2
  exit 1
}

# ---------- 1. 可在任何信号之前发现的本地运行环境错误预检 ----------

if [ ! -x "$DSH_WEB_BIN" ]; then
  preflight_fail "启动器不存在或不可执行：$DSH_WEB_BIN"
fi
if [ ! -d "$WORKDIR" ] || ! (cd "$WORKDIR" 2>/dev/null); then
  preflight_fail "工作目录不存在或不可进入：$WORKDIR"
fi
probe="$STATE_DIR/.restart-write-probe.$$"
if ! mkdir -p "$STATE_DIR" 2>/dev/null || ! ( set -o noclobber; printf '' > "$probe" ) 2>/dev/null; then
  preflight_fail "状态目录不可创建或不可写：$STATE_DIR"
fi
rm -f "$probe" 2>/dev/null || true

# ---------- 2. 调用来源安全检查（环境标记 + 3081 监听身份核对） ----------

if [ -n "${DSH_SESSION_ID:-}" ]; then
  refuse "当前环境含 DSH_SESSION_ID，属于 DSH 会话内部调用，会话内重启会连带销毁当前宿主"
fi
if [ -n "${DSH_SHELL:-}" ]; then
  refuse "当前环境含 DSH_SHELL，属于 DSH 托管 shell 环境"
fi

# 查询 3081 监听进程身份（ss -ltnp 给出 pid=）；查询失败或端口有监听却拿不到 pid 一律 fail-safe 拒绝。
ss_out=$("$SS_BIN" -ltnp "( sport = :$PORT )" 2>/dev/null) || refuse "无法执行 ss 查询 ${PORT} 监听进程，不能确认端口归属"
declare -A LISTEN_PIDS=()
has_port_listen=0
if printf '%s\n' "$ss_out" | grep -q 'LISTEN'; then
  has_port_listen=1
  while IFS= read -r ln; do
    while [[ "$ln" =~ pid=([0-9]+) ]]; do
      LISTEN_PIDS["${BASH_REMATCH[1]}"]=1
      ln="${ln#*"${BASH_REMATCH[0]}"}"
    done
  done <<< "$ss_out"
fi

# 扫描 dsh web 候选：只排除脚本自身 PID，绝不错误排除直属父进程 $PPID。
SELF=$$
MYPID=$PPID
declare -a CAND_PIDS=()
declare -A CAND_PORT=()
for d in "$PROC_ROOT"/[0-9]*; do
  [ -d "$d" ] || continue
  p=${d##*/}
  [ "$p" = "$SELF" ] && continue
  c=$(cat "$d/comm" 2>/dev/null || true)
  [[ "$c" == node* ]] || continue
  if ! tr '\0' ' ' < "$d/cmdline" 2>/dev/null | grep -qE '(dsh|npx)[^ ]* web( |$)'; then continue; fi
  CAND_PIDS+=("$p")
  argv=()
  mapfile -d '' -t argv < "$d/cmdline" 2>/dev/null || true
  ap=""
  for ((j = 0; j < ${#argv[@]}; j++)); do
    case "${argv[j]}" in
      --port) [ $((j + 1)) -lt ${#argv[@]} ] && ap="${argv[j + 1]}" ;;
      --port=*) ap="${argv[j]#--port=}" ;;
    esac
  done
  CAND_PORT["$p"]="$ap"
done

# 只把「经 ss 确认监听 3081 且 argv --port（若有）不矛盾」的候选当作停止目标。
# 明确的其他端口实例（如 --port 3001）永不成为停止目标；归属不明的实例宁可拒绝也不误停。
declare -a TARGETS=()
for p in ${CAND_PIDS[@]+"${CAND_PIDS[@]}"}; do
  ap="${CAND_PORT[$p]}"
  if [ -n "${LISTEN_PIDS[$p]:-}" ]; then
    if [ -n "$ap" ] && [ "$ap" != "$PORT" ]; then
      refuse "进程 PID=$p 参数声明 --port $ap 却监听 ${PORT}，端口归属不一致不能确认"
    fi
    TARGETS+=("$p")
  else
    if [ -n "$ap" ] && [ "$ap" != "$PORT" ] && [[ "$ap" =~ ^[0-9]+$ ]]; then
      continue
    fi
    refuse "存在 dsh web 进程 PID=$p 但未确认其监听 ${PORT}（--port 参数为 '${ap:-未指定}'），不能确认目标归属"
  fi
done

if [ "${#TARGETS[@]}" -gt 1 ]; then
  refuse "有多个进程被确认监听 ${PORT}（PID=${TARGETS[*]}），无法唯一确认停止目标"
fi
if [ "${#TARGETS[@]}" -eq 0 ] && [ "$has_port_listen" = "1" ]; then
  refuse "${PORT} 端口已有监听，但监听者不是可确认的 dsh web 实例（或 ss 未提供 pid），拒绝启动以免误伤或端口冲突"
fi
TARGET="${TARGETS[0]:-}"

# ---------- 3. 祖先链检查：不得来自任何 dsh web 宿主树，且链条须完整可读至 PID 1 ----------

PPID_VAL=""
read_ppid() {
  local pid="$1" raw tail_str state_field rest_str
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  raw=$(cat "$PROC_ROOT/$pid/stat" 2>/dev/null) || return 1
  [ -n "$raw" ] || return 1
  tail_str="${raw##*) }"
  [ "$tail_str" != "$raw" ] || return 1
  state_field="${tail_str%% *}"
  rest_str="${tail_str#* }"
  [[ "$state_field" =~ ^[A-Za-z]$ ]] || return 1
  [ "$rest_str" != "$tail_str" ] || return 1
  PPID_VAL="${rest_str%% *}"
  [[ "$PPID_VAL" =~ ^[0-9]+$ ]] || return 1
  return 0
}

cur="$MYPID"
steps=0
while true; do
  read_ppid "$cur" || refuse "无法读取祖先进程 PID=$cur 的信息（可能已退出、不可读或格式异常），不能确认调用来源安全"
  if [ "$cur" != "1" ]; then
    for cpid in ${CAND_PIDS[@]+"${CAND_PIDS[@]}"}; do
      if [ "$cur" = "$cpid" ]; then
        if [ "$cur" = "$TARGET" ]; then
          refuse "调用来自要停止的 ${PORT} 宿主进程树（祖先 PID=$cur 即本次停止目标）"
        fi
        refuse "调用来自另一个 dsh web 实例进程树（祖先 PID=$cur），禁止在 DSH 会话内执行重启"
      fi
    done
    [ "$PPID_VAL" -ge 1 ] || refuse "祖先链在到达 PID 1 之前中断（PID=$cur 的 PPID=$PPID_VAL），不能确认调用来源安全"
    next="$PPID_VAL"
    steps=$((steps + 1))
    [ "$steps" -le 64 ] || refuse "祖先链超过 64 层（疑似循环或异常结构），不能确认调用来源安全"
    [ "$next" != "$cur" ] || refuse "祖先链存在自指环（PID=$cur 的父进程为自己）"
    cur="$next"
  else
    [ "$PPID_VAL" = "0" ] || refuse "PID 1 的父进程字段异常（PPID=$PPID_VAL），不能确认进程视图可靠"
    break
  fi
done

# ---------- 4. 语法预检：失败则旧服务不动 ----------

export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
. "$NVM_DIR/nvm.sh" >/dev/null 2>&1
nvm use 26.14.0 >/dev/null 2>&1

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
node --check "$SRC/index.js"
node --check "$SRC/client.js"
node --check "$SRC/i18n.js"
echo "语法检查通过"

# ---------- 5. 停旧与起新（此前所有可预检项均已通过，未发送过任何信号） ----------

LOG="$STATE_DIR/dsh-web-mp-$(date +%Y%m%d-%H%M%S).log"
if [ -n "$TARGET" ]; then
  echo "停止 PID=$TARGET"
  if ! "$KILL_BIN" -TERM "$TARGET" 2>/dev/null; then
    echo "ABORT: 向目标 PID=$TARGET 发送 TERM 失败，未继续启动新实例" >&2
    exit 1
  fi
  exited=0
  for ((i = 1; i <= STOP_TRIES; i++)); do
    if ! "$KILL_BIN" -0 "$TARGET" 2>/dev/null; then
      echo "已退出（${i}×${STOP_INTERVAL}s）"
      exited=1
      break
    fi
    sleep "$STOP_INTERVAL"
  done
  if [ "$exited" != "1" ] || "$KILL_BIN" -0 "$TARGET" 2>/dev/null; then
    echo "ABORT: 目标 PID=$TARGET 未退出，未继续启动新实例" >&2
    exit 1
  fi
else
  echo "没有正在运行的 ${PORT} dsh web，直接启动"
fi

cd "$WORKDIR"
setsid nohup "$DSH_WEB_BIN" >"$LOG" 2>&1 </dev/null &
STARTED_PID=$!
echo "$STARTED_PID" >"$STATE_DIR/dsh-web-mode.pid"
echo "$LOG" >"$STATE_DIR/dsh-web-mode.logpath"

ready=0
for ((i = 1; i <= READY_TRIES; i++)); do
  sleep "$READY_INTERVAL"
  if "$SS_BIN" -ltn "( sport = :$PORT )" 2>/dev/null | grep -q LISTEN \
     && grep -qE "http://127\.0\.0\.1:${PORT}/\?token=" "$LOG" 2>/dev/null; then
    echo "就绪（${i}×${READY_INTERVAL}s）"
    ready=1
    break
  fi
  if ! "$KILL_BIN" -0 "$STARTED_PID" 2>/dev/null; then
    echo "ABORT: 启动器退出（未通过就绪检查）" >&2
    cat "$LOG" 2>/dev/null || true
    exit 1
  fi
done

if [ "$ready" != "1" ]; then
  echo "ABORT: 启动超时未就绪（${READY_TRIES} 次检查内未同时满足 ${PORT} 监听与新 token 日志）" >&2
  "$KILL_BIN" -TERM "$STARTED_PID" 2>/dev/null || true
  exit 1
fi

sleep "$READY_INTERVAL"
cat "$LOG"
echo "TOKEN=$(grep -aoE 'token=[A-Za-z0-9_-]+' "$LOG" | tail -1 | cut -d= -f2 || true)"
