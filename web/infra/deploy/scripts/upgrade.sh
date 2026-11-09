#!/usr/bin/env bash
# 升级到新版本：先备份，再拉新镜像、迁移、切换；任何一步失败自动回到上一版本（必要时用升级前的备份恢复数据库）。
#   scripts/upgrade.sh <新版本标签，例如 v0.3.0>
source "$(dirname "$0")/common.sh"
load_env
# 早期部署没有内容包签名种子：升级时补上（已有则不动）
ensure_package_signing_seed

NEW="${1:-}"
[[ -n "$NEW" ]] || die "用法：scripts/upgrade.sh <新版本标签>"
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
info "数据库迁移"
MIGRATED=1
db_cli up
info "切换服务"
"${DC[@]}" up -d --wait api admin
wait_ready
trap - ERR
echo "$NEW" > .deployed-version
ok "已升级到 $NEW（升级前备份：$DUMP）"
