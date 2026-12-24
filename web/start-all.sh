#!/usr/bin/env bash
# 亿卡通一键启动：SillyTavern（酒馆，8788）+ 网页版服务（8787）
# tavern 进程崩溃自动重启；Ctrl+C 一并停止两者。
set -u
cd "$(dirname "$0")"

TAVERN_LOOP_PID=0
SRV_PID=0

cleanup() {
  # 终止 tavern 守护循环及其子进程，再停主服务
  if [ "$TAVERN_LOOP_PID" -ne 0 ]; then
    pkill -P "$TAVERN_LOOP_PID" 2>/dev/null
    kill "$TAVERN_LOOP_PID" 2>/dev/null
  fi
  [ "$SRV_PID" -ne 0 ] && kill "$SRV_PID" 2>/dev/null
  wait 2>/dev/null
  exit 0
}
trap cleanup INT TERM

# SillyTavern 守护循环：崩溃 3 秒后自动重启
# 注意：必须以 tavern/ 为 cwd 启动，否则 ST 找不到 ./config.yaml 会退回默认配置（8000 端口）
(
  cd tavern
  while true; do
    node server.js
    echo "[start-all] tavern 进程退出，3 秒后自动重启…"
    sleep 3
  done
) &
TAVERN_LOOP_PID=$!

# 等酒馆端口就绪（最多 20s，未就绪也不阻塞主服务启动）
for _ in $(seq 1 20); do
  if node -e "require('http').get({host:'127.0.0.1',port:8788,path:'/',timeout:1000},r=>{process.exit(0)}).on('error',()=>process.exit(1)).on('timeout',()=>process.exit(1))" 2>/dev/null; then
    echo "[start-all] SillyTavern 已就绪: http://127.0.0.1:8788/"
    break
  fi
  sleep 1
done

# 主服务（前台运行，Ctrl+C 触发 cleanup）
node server.js &
SRV_PID=$!
wait "$SRV_PID"
