#!/bin/sh
# 一次性 PITR 恢复助手：在临时容器里用基础备份 + WAL 归档重建数据目录。
#   用法：zj-pitr-restore.sh /backups/base/<时间戳> ['恢复目标时间，如 2026-11-17 03:00:00+00']
# 由部署包 scripts/restore.sh --pitr 调用；不要在正在运行的 postgres 容器里执行（会清空数据目录）。
set -eu

base="${1:?用法：zj-pitr-restore.sh /backups/base/<时间戳> [恢复目标时间]}"
target="${2:-}"
: "${PGDATA:=/var/lib/postgresql/18/docker}"
mkdir -p "$PGDATA"

[ -f "$base/base.tar.gz" ] || { echo "缺少 $base/base.tar.gz（先运行 scripts/backup.sh --base）" >&2; exit 1; }
[ -d /backups/wal ] || { echo "缺少 /backups/wal（WAL 归档目录）" >&2; exit 1; }

# 数据目录必须是空的：先清掉旧集群，避免把旧文件混进恢复结果
find "$PGDATA" -mindepth 1 -maxdepth 1 -exec rm -rf {} +
tar -xzf "$base/base.tar.gz" -C "$PGDATA"
chmod 700 "$PGDATA"

{
  echo "restore_command = 'gunzip -c /backups/wal/%f.gz > %p'"
  if [ -n "$target" ]; then
    echo "recovery_target_time = '$target'"
  fi
  echo "recovery_target_action = 'promote'"
} >> "$PGDATA/postgresql.auto.conf"
touch "$PGDATA/recovery.signal"

chown -R postgres:postgres "$PGDATA"

echo "已从 $base 重建 $PGDATA${target:+，恢复到 $target}；启动 postgres 即开始回放 WAL"
