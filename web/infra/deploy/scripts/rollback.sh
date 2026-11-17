#!/usr/bin/env bash
# 按标签回滚到旧版本：
#   scripts/rollback.sh <旧版本标签> [--restore <升级前的备份 .dump>]
# 新版本没有执行过迁移（或迁移只加不改）时只切镜像；执行过不兼容迁移时，用 --restore 恢复升级前的备份，
# 或先用新版本镜像回退迁移：docker compose run --rm api node /app/packages/db/src/cli.ts down --to <旧版本最后一条迁移>
source "$(dirname "$0")/common.sh"
load_env

TARGET="${1:-}"
[[ -n "$TARGET" ]] || die "用法：scripts/rollback.sh <旧版本标签> [--restore <备份文件>]"
DUMP=""
if [[ "${2:-}" == "--restore" ]]; then DUMP="${3:?--restore 需要备份文件}"; fi

info "回滚 ${ZJ_VERSION:-?} → $TARGET"
set_env ZJ_VERSION "$TARGET"
load_env
"${DC[@]}" pull api admin
# postgres 镜像带 WAL 压缩归档脚本：老机器必须换上新镜像，否则归档失败、pg_wal 会涨满磁盘
"${DC[@]}" pull postgres 2>/dev/null || "${DC[@]}" build postgres
if [[ -n "$DUMP" ]]; then
  "$DEPLOY_DIR/scripts/restore.sh" "$DUMP" --yes
else
  "${DC[@]}" up -d --wait api admin
  wait_ready || die "回滚后 api 未就绪：可能需要 --restore 升级前的备份"
fi
echo "$TARGET" > .deployed-version
ok "已回滚到 $TARGET"
