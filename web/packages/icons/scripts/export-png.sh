#!/usr/bin/env bash
# 导出后台的 PNG 图标（favicon 32、apple-touch 180、PWA 192/512、maskable 512）到 apps/admin/public。
# 需要 rsvg-convert（Debian/Ubuntu: apt install librsvg2-bin）。先在 web/ 下 pnpm gen 生成 SVG。
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
pub="$here/../../apps/admin/public"
brand="$here/brand"
# 小尺寸用带圆角的印面；apple-touch 与 maskable 用满版自适应图标（系统自己裁圆角/圆形）
rsvg-convert -w 32 -h 32 "$brand/mark.svg" -o "$pub/favicon-32.png"
rsvg-convert -w 192 -h 192 "$brand/mark.svg" -o "$pub/icon-192.png"
rsvg-convert -w 512 -h 512 "$brand/mark.svg" -o "$pub/icon-512.png"
rsvg-convert -w 180 -h 180 "$brand/appicon-adaptive.svg" -o "$pub/apple-touch-icon.png"
rsvg-convert -w 512 -h 512 "$brand/appicon-adaptive.svg" -o "$pub/icon-maskable-512.png"
echo "✓ PNG 图标已写入 $pub"
