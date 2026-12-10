#!/usr/bin/env bash
# 装马甲插件到 profile。可重复执行；装前备份，出问题用 uninstall.sh 还原。
# 用法：bash install.sh [profile名]   默认 web
#
# 走 bundle 机制：插件自带的 cordis.patch.yml 由 dsh 自动应用，不需要在 profile
# patch 里再插一行——两者同时存在会产生重复的插件行。
set -euo pipefail

PROFILE="${1:-web}"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DIR="${DSH_HOME:-$HOME/.dsh}/profiles/$PROFILE"
PKG="dsh-majia"
LINK="$DIR/node_modules/$PKG"

echo "目标：$DIR"
[ -d "$DIR" ] || { echo "找不到 profile：$DIR" >&2; exit 1; }
cd "$DIR"

[ -f package.json.bak-majia ] || cp package.json package.json.bak-majia

# 1. 包本体：符号链接到源码目录
mkdir -p node_modules
if [ -L "$LINK" ]; then
  rm -f "$LINK"
elif [ -e "$LINK" ]; then
  echo "node_modules/$PKG 已存在且不是符号链接，先移走再装" >&2
  exit 1
fi
ln -s "$SRC" "$LINK"
echo "已链接：$LINK -> $SRC"

# 2. 依赖 + bundle 注册
SRC="$SRC" PKG="$PKG" node -e '
const fs = require("fs")
const p = JSON.parse(fs.readFileSync("package.json", "utf8"))
const pkg = process.env.PKG
p.dependencies = p.dependencies || {}
// 清掉旧的本地挂载名，避免同时存在两份
for (const old of ["@local/dsh-mode-panel"]) delete p.dependencies[old]
p.dependencies[pkg] = "link:" + process.env.SRC
p.dsh = p.dsh || {}
p.dsh.profile = p.dsh.profile || {}
const bundles = p.dsh.profile.bundles = p.dsh.profile.bundles || []
for (const old of ["@local/dsh-mode-panel"]) {
  const i = bundles.indexOf(old)
  if (i >= 0) bundles.splice(i, 1)
}
if (!bundles.includes(pkg)) bundles.push(pkg)
fs.writeFileSync("package.json", JSON.stringify(p, null, 2) + "\n")
'

# 3. 清掉旧版本留下的手动挂载行（会和 bundle patch 重复）
if grep -qE "name: '@local/dsh-mode-panel'|name: 'dsh-majia'" cordis.patch.yml 2>/dev/null; then
  cp cordis.patch.yml cordis.patch.yml.bak-majia
  PKG="$PKG" node -e '
const fs = require("fs")
const pkg = process.env.PKG
const lines = fs.readFileSync("cordis.patch.yml", "utf8").split("\n")
const out = []
for (let i = 0; i < lines.length; i++) {
  const line = lines[i]
  if (line.includes("name: \x27@local/dsh-mode-panel\x27") || line.includes("name: \x27" + pkg + "\x27")) {
    while (out.length && (out[out.length - 1].trim() === "- insert:" || out[out.length - 1].trim().startsWith("# 马甲"))) out.pop()
    if (out.length && /^\s*- id: (mode-panel|majia)$/.test(out[out.length - 1])) out.pop()
    while (i + 1 < lines.length && /^\s{4,}(id:|config:|- )/.test(lines[i + 1])) i++
    continue
  }
  out.push(line)
}
fs.writeFileSync("cordis.patch.yml", out.join("\n").replace(/\n{3,}/g, "\n\n"))
'
  echo "已清掉 profile patch 里的手动挂载行"
fi

echo "已装到 $DIR"
echo "重启：bash restart.sh（会换 token）"
