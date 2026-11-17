#!/usr/bin/env bash
# 升级到新版本：先备份，再拉新镜像、迁移、切换；任何一步失败自动回到上一版本（必要时用升级前的备份恢复数据库）。
#   scripts/upgrade.sh <新版本标签，例如 ZJ1.0.4> [--new-seed]
#   --new-seed：.env 缺内容包签名种子时生成新种子；已有平台严禁使用（换种子全场终端验签失败），见 common.sh。
source "$(dirname "$0")/common.sh"
load_env

NEW=""
ALLOW_NEW_PACKAGE_SEED=0
for arg in "$@"; do
  case "$arg" in
    --new-seed) ALLOW_NEW_PACKAGE_SEED=1 ;;
    -*) die "未知参数 $arg" ;;
    *) [[ -z "$NEW" ]] || die "用法：scripts/upgrade.sh <新版本标签> [--new-seed]"; NEW="$arg" ;;
  esac
done
export ALLOW_NEW_PACKAGE_SEED
[[ -n "$NEW" ]] || die "用法：scripts/upgrade.sh <新版本标签，例如 ZJ1.0.4> [--new-seed]"
# 内容包签名种子缺失直接报错退出（已有则不动）：沿用平台已有种子，不自动生成
ensure_package_signing_seed
OLD="${ZJ_VERSION:?.env 里没有 ZJ_VERSION}"
[[ "$NEW" != "$OLD" ]] || die "已经是 $NEW"

info "升级 $OLD → $NEW：先备份"
DUMP="$("$DEPLOY_DIR/scripts/backup.sh" | tail -1)"
[[ -f "$DUMP" ]] || die "备份失败，未升级"

MIGRATED=0
rollback() {
  echo "✗ 升级失败，回到 $OLD" >&2
  set_env ZJ_VERSION "$OLD"
  load_env
  if [[ $MIGRATED -eq 1 ]]; then
    echo "› 新版本已执行迁移，用升级前的备份恢复数据库：$DUMP" >&2
    "$DEPLOY_DIR/scripts/restore.sh" "$DUMP" --yes
  else
    "${DC[@]}" up -d --wait
  fi
  echo "$OLD" > .deployed-version
  exit 1
}
trap rollback ERR

set_env ZJ_VERSION "$NEW"
load_env
info "拉取 $NEW 镜像"
"${DC[@]}" pull api admin
# postgres 镜像带 WAL 压缩归档脚本：老机器必须换上新镜像，否则归档失败、pg_wal 会涨满磁盘
"${DC[@]}" pull postgres 2>/dev/null || "${DC[@]}" build postgres
info "数据库迁移"
MIGRATED=1
db_cli up
info "切换服务"
"${DC[@]}" up -d --wait api admin
wait_ready
trap - ERR
echo "$NEW" > .deployed-version
ok "已升级到 $NEW（升级前备份：$DUMP）"
