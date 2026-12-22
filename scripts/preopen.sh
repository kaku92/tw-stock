#!/usr/bin/env bash
# 開盤前接力：GitHub 的排程會遲到或漏跑，但「已經在跑的工作」可以自己看時鐘。
# 半夜任何一次排程只要有跑起來，就在這裡等到美股收盤後（05:35）與開盤前（08:20，台灣時間）準時叫更新程式。
# 測試用：DRY=1 只印出計畫，NOW=epoch 秒數可以假裝現在時間。
set -euo pipefail
export TZ=Asia/Taipei
MAX_WAIT=$((5 * 3600 + 45 * 60))   # GitHub 一個工作最長 6 小時
HANDOFF=${HANDOFF:-false}          # true = 05:35 那一棒交接來的，剛更新過，不用馬上再更新

now=${NOW:-$(date +%s)}
at() { date -d "$(date -d "@$now" +%F) $1" +%s; }
fmt() { date -d "@$1" '+%m/%d %H:%M'; }
workday() { [ "$(date -d "@$1" +%u)" -le 5 ]; }

run() {   # 叫 GitHub 開始跑某個工作流程；失敗就多試幾次
  echo "啟動 $*"
  [ -n "${DRY:-}" ] && return 0
  for i in 1 2 3 4 5; do gh workflow run "$@" --ref main && return 0; sleep $((i * 10)); done
  return 1
}

first=$(at 05:35); last=$(at 08:20); open=$(at 08:55)
if [ "$now" -lt "$first" ]; then target=$first
elif [ "$now" -lt "$open" ]; then target=$last
else target=$(date -d "$(date -d "@$now" +%F) 05:35 tomorrow" +%s); fi

if ! workday "$target" || [ $((target - now)) -gt $MAX_WAIT ]; then
  echo "$(fmt "$now")：離下一次開盤前更新（$(fmt "$target")）太久或是週末，這次不用等"; exit 0
fi

# 排程遲到，已經過了 05:35：先立刻更新一次
if [ "$now" -ge "$first" ] && [ "$now" -lt "$open" ] && [ "$HANDOFF" != true ]; then run update-data.yml; fi
[ "$now" -ge "$target" ] && [ "$HANDOFF" != true ] && exit 0

echo "$(fmt "$now")：等到 $(fmt "$target")"
if [ -z "${DRY:-}" ]; then
  while left=$((target - $(date +%s))); [ "$left" -gt 0 ]; do sleep $((left < 300 ? left : 300)); done
fi
run update-data.yml
# 05:35 這一棒跑完，交給下一棒等 08:20
if [ "$(date -d "@$target" +%H%M)" = 0535 ]; then run preopen.yml -f handoff=true; fi
