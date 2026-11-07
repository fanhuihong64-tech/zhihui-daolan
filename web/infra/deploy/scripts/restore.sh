#!/usr/bin/env bash
# 从备份恢复（会覆盖当前数据，先停 api 与入口）：
#   scripts/restore.sh <数据库备份 .dump 文件> [--with-objects] [--yes]
# --with-objects：同时把 backups/objects 同步回对象存储（会删除备份之后新增的对象）。
# 时间点恢复（PITR，用 base + wal）步骤见 docs/部署与运维.md。
source "$(dirname "$0")/common.sh"
load_env

DUMP="${1:-}"
[[ -n "$DUMP" && -f "$DUMP" ]] || die "用法：scripts/restore.sh <备份文件.dump> [--with-objects] [--yes]"
shift
OBJECTS=0
YES=0
for arg in "$@"; do
  case "$arg" in
    --with-objects) OBJECTS=1 ;;
    --yes) YES=1 ;;
    *) die "未知参数 $arg" ;;
  esac
done
if [[ $YES -ne 1 ]]; then
  read -r -p "将用 $DUMP 覆盖当前数据库$([[ $OBJECTS -eq 1 ]] && echo '与对象存储')，输入 yes 继续：" answer
  [[ "$answer" == "yes" ]] || die "已取消"
fi

info "停止对外服务"
"${DC[@]}" stop admin api gateway 2>/dev/null || "${DC[@]}" stop admin api
"${DC[@]}" up -d --wait postgres redis storage

info "恢复数据库"
"${DC[@]}" exec -T postgres pg_restore -U "${PG_SUPERUSER:-zhijing}" -d "${PG_DATABASE:-zhijing}" \
  --clean --if-exists --single-transaction --exit-on-error < "$DUMP"

if [[ $OBJECTS -eq 1 ]]; then
  info "恢复对象存储"
  "${DC[@]}" run --rm -T tools sync /backups/objects "zj:${S3_BUCKET:-zhijing}"
fi

info "启动服务"
"${DC[@]}" up -d --wait
wait_ready || die "恢复后 api 未就绪：docker compose logs api 查看原因"
ok "恢复完成"
