#!/usr/bin/env bash
# 备份：数据库全量（pg_dump 自定义格式）+ 对象存储镜像，可选物理基础备份（配合 WAL 归档做 PITR）与异地推送。
#   scripts/backup.sh [--base]
# 建议 cron 每日一次：0 3 * * * /opt/zhijing/scripts/backup.sh >> /var/log/zhijing-backup.log 2>&1
# 最后一行输出本次数据库备份文件路径（upgrade.sh 据此在失败时恢复）。
source "$(dirname "$0")/common.sh"
load_env

BASE=0
[[ "${1:-}" == "--base" ]] && BASE=1
TS="$(date -u +%Y%m%dT%H%M%SZ)"
ROOT="${ZJ_BACKUP_DIR:-./backups}"
mkdir -p "$ROOT/db" "$ROOT/objects"

DUMP="db/zhijing-${TS}-${ZJ_VERSION:-unknown}.dump"
info "数据库全量备份 → $ROOT/$DUMP"
"${DC[@]}" exec -T postgres pg_dump -U "${PG_SUPERUSER:-zhijing}" -d "${PG_DATABASE:-zhijing}" -Fc -Z 6 > "$ROOT/$DUMP"
[[ -s "$ROOT/$DUMP" ]] || die "备份文件为空"

if [[ $BASE -eq 1 ]]; then
  info "物理基础备份（PITR 起点）→ $ROOT/base/$TS"
  "${DC[@]}" exec -T postgres pg_basebackup -U "${PG_SUPERUSER:-zhijing}" -D "/backups/base/$TS" -Ft -z -X fetch
fi

info "对象存储镜像 → $ROOT/objects"
"${DC[@]}" run --rm -T tools sync "zj:${S3_BUCKET:-zhijing}" /backups/objects

KEEP="${BACKUP_KEEP_DAYS:-14}"
find "$ROOT/db" -name '*.dump' -mtime "+$KEEP" -delete
find "$ROOT/wal" -type f -mtime "+$KEEP" -delete 2>/dev/null || true
find "$ROOT/base" -mindepth 1 -maxdepth 1 -type d -mtime "+$KEEP" -exec rm -rf {} + 2>/dev/null || true

if [[ -n "${OFFSITE_S3_BUCKET:-}" ]]; then
  info "推送异地备份 → offsite:${OFFSITE_S3_BUCKET}/zhijing"
  "${DC[@]}" run --rm -T tools sync /backups "offsite:${OFFSITE_S3_BUCKET}/zhijing"
fi
ok "备份完成"
echo "$ROOT/$DUMP"
