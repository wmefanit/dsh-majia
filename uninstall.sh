#!/usr/bin/env bash
# 还原马甲插件：恢复备份的 patch 与 package.json，删掉符号链接。
set -euo pipefail

PROFILE="${1:-web}"
DIR="${DSH_HOME:-$HOME/.dsh}/profiles/$PROFILE"
[ -d "$DIR" ] || { echo "找不到 profile：$DIR" >&2; exit 1; }
cd "$DIR"

[ -f cordis.patch.yml.bak-majia ] && mv -f cordis.patch.yml.bak-majia cordis.patch.yml
[ -f cordis.patch.yml.bak-mode-panel ] && mv -f cordis.patch.yml.bak-mode-panel cordis.patch.yml
[ -f package.json.bak-majia ] && mv -f package.json.bak-majia package.json
[ -f package.json.bak-mode-panel ] && mv -f package.json.bak-mode-panel package.json
rm -f node_modules/dsh-majia node_modules/@local/dsh-mode-panel

echo "已还原 $DIR"
