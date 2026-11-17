#!/bin/sh
# PostgreSQL archive_command：把 WAL 段压缩写进 /backups/wal。
#   用法（由 postgres 在 archive_command 里调用）：zj-wal-archive.sh <源 WAL 路径> <WAL 文件名>
# 规则：
#   - 先写 .part 再原子改名，断电不会留下半个 .gz；
#   - 目标已存在时解压比对：内容一致返回 0（崩溃后重复归档不会卡住），不一致返回 1（真损坏，让 PG 报错）。
set -eu

src="${1:?用法：zj-wal-archive.sh <源 WAL> <WAL 文件名>}"
name="${2:?用法：zj-wal-archive.sh <源 WAL> <WAL 文件名>}"
dst="/backups/wal/${name}.gz"

mkdir -p /backups/wal

if [ -e "$dst" ]; then
  if gzip -dc "$dst" 2>/dev/null | cmp -s - "$src"; then
    exit 0
  fi
  echo "zj-wal-archive: $dst 已存在且与 $src 内容不一致" >&2
  exit 1
fi

tmp="${dst}.part"
trap 'rm -f "$tmp"' EXIT
gzip -6 -c "$src" > "$tmp"
mv -f "$tmp" "$dst"
trap - EXIT
