#!/usr/bin/env bash
# 备份：数据库全量（pg_dump 自定义格式）+ 对象存储镜像，可选物理基础备份（配合 WAL 归档做 PITR）与异地推送。
#   scripts/backup.sh [--base]
# 建议 cron：每日一次不带参数；每周一次加 --base（只有基础备份 + WAL 才能时间点恢复）。
#   0 3 * * *  /opt/zhijing/scripts/backup.sh        >> /var/log/zhijing-backup.log 2>&1
#   30 3 * * 0 /opt/zhijing/scripts/backup.sh --base >> /var/log/zhijing-backup.log 2>&1
# WAL 由 postgres 的 archive_command 持续写入 backups/wal/*.gz（见 compose.yml 与 docs/部署与运维.md）。
# 最后一行输出本次数据库备份文件路径（upgrade.sh 据此在失败时恢复）。
source "$(dirname "$0")/common.sh"
load_env

BASE=0
[[ "${1:-}" == "--base" ]] && BASE=1
TS="$(date -u +%Y%m%dT%H%M%SZ)"
ROOT="${ZJ_BACKUP_DIR:-./backups}"
mkdir -p "$ROOT/db" "$ROOT/objects" "$ROOT/wal"

DUMP="db/zhijing-${TS}-${ZJ_VERSION:-unknown}.dump"
info "数据库全量备份 → $ROOT/$DUMP"
"${DC[@]}" exec -T postgres pg_dump -U "${PG_SUPERUSER:-zhijing}" -d "${PG_DATABASE:-zhijing}" -Fc -Z 6 > "$ROOT/$DUMP"
[[ -s "$ROOT/$DUMP" ]] || die "备份文件为空"

if [[ $BASE -eq 1 ]]; then
  info "物理基础备份（PITR 起点）→ $ROOT/base/$TS"
  "${DC[@]}" exec -T postgres pg_basebackup -U "${PG_SUPERUSER:-zhijing}" -D "/backups/base/$TS" -Ft -z -X fetch
else
  info "本次未做基础备份；WAL 要配合 --base 才能做时间点恢复（默认仍是每日只跑全量，是否改成每日带 base 待定）"
fi

info "对象存储镜像 → $ROOT/objects"
"${DC[@]}" run --rm -T tools sync "zj:${S3_BUCKET:-zhijing}" /backups/objects

KEEP="${BACKUP_KEEP_DAYS:-14}"
find "$ROOT/db" -name '*.dump' -mtime "+$KEEP" -delete
# WAL 按 mtime 清理（.gz 与残留 .part 都适用）；更严格的“只留最老基础备份之后”见 docs/部署与运维.md
find "$ROOT/wal" -maxdepth 1 -type f -mtime "+$KEEP" -delete 2>/dev/null || true
find "$ROOT/wal" -maxdepth 1 -name '*.part' -mtime +1 -delete 2>/dev/null || true
find "$ROOT/base" -mindepth 1 -maxdepth 1 -type d -mtime "+$KEEP" -exec rm -rf {} + 2>/dev/null || true

if [[ -n "${OFFSITE_S3_BUCKET:-}" ]]; then
  info "推送异地备份 → offsite:${OFFSITE_S3_BUCKET}/zhijing"
  "${DC[@]}" run --rm -T tools sync /backups "offsite:${OFFSITE_S3_BUCKET}/zhijing"
fi
ok "备份完成"
echo "$ROOT/$DUMP"
