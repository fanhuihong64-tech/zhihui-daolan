#!/usr/bin/env bash
# 从备份恢复（会覆盖当前数据，先停 api 与入口）：
#   scripts/restore.sh <数据库备份 .dump> [--with-objects] [--yes]      只恢复数据库
#   scripts/restore.sh --pitr [<基础备份目录或时间戳>] [--target-time '<UTC>'] [--with-objects] [--yes]
#                                                                       时间点恢复（基础备份 + WAL 归档）
# --with-objects：同时把 backups/objects 同步回对象存储（会删除备份之后新增的对象）。
# 时间点恢复的 WAL 是 archive_command 压缩写入的 *.gz，restore_command 用 gunzip -c 解给 PostgreSQL。
source "$(dirname "$0")/common.sh"
load_env

PITR=0
DUMP=""
BASE=""
TARGET_TIME=""
OBJECTS=0
YES=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --pitr) PITR=1; shift ;;
    --target-time) TARGET_TIME="${2:?--target-time 需要时间值}"; shift 2 ;;
    --with-objects) OBJECTS=1; shift ;;
    --yes) YES=1; shift ;;
    -*) die "未知参数 $1" ;;
    *)
      if [[ $PITR -eq 1 && -z "$BASE" ]]; then
        BASE="$1"
      elif [[ -z "$DUMP" ]]; then
        DUMP="$1"
      else
        die "多余的参数 $1"
      fi
      shift
      ;;
  esac
done

if [[ $PITR -eq 0 ]]; then
  [[ -n "$DUMP" && -f "$DUMP" ]] || die "用法：scripts/restore.sh <备份文件.dump> [--with-objects] [--yes]"
else
  ROOT="${ZJ_BACKUP_DIR:-./backups}"
  ABS_ROOT="$(cd "$ROOT" 2>/dev/null && pwd)" || die "备份目录不存在：$ROOT"
  if [[ -z "$BASE" ]]; then
    BASE="$(ls -1dt "$ABS_ROOT"/base/*/ 2>/dev/null | head -1)"
    [[ -n "$BASE" ]] || die "没有基础备份：先运行 scripts/backup.sh --base"
  fi
  if [[ "$BASE" != /* ]]; then BASE="$ABS_ROOT/$BASE"; fi
  ABS_BASE="$(cd "$BASE" 2>/dev/null && pwd)" || die "基础备份目录不存在：$BASE"
  [[ "$ABS_BASE" == "$ABS_ROOT"/* ]] || die "基础备份必须放在 ZJ_BACKUP_DIR（$ABS_ROOT）下"
  [[ -f "$ABS_BASE/base.tar.gz" ]] || die "缺少 $ABS_BASE/base.tar.gz（先运行 scripts/backup.sh --base）"
  CONTAINER_BASE="/backups/${ABS_BASE#"$ABS_ROOT"/}"
fi

if [[ $YES -ne 1 ]]; then
  if [[ $PITR -eq 1 ]]; then
    read -r -p "将清空数据库并用 ${BASE} + WAL 恢复到${TARGET_TIME:-最新}，输入 yes 继续：" answer
  else
    read -r -p "将用 $DUMP 覆盖当前数据库$([[ $OBJECTS -eq 1 ]] && echo '与对象存储')，输入 yes 继续：" answer
  fi
  [[ "$answer" == "yes" ]] || die "已取消"
fi

info "停止对外服务"
"${DC[@]}" stop admin api gateway 2>/dev/null || "${DC[@]}" stop admin api

if [[ $PITR -eq 1 ]]; then
  info "停止 postgres，用基础备份 + WAL 重建数据目录"
  "${DC[@]}" stop postgres
  "${DC[@]}" run --rm --no-deps --entrypoint /usr/local/bin/zj-pitr-restore.sh \
    postgres "$CONTAINER_BASE" "$TARGET_TIME"
  info "启动 postgres 并回放 WAL（.gz 由 gunzip 解压），完成后自动提升"
  "${DC[@]}" up -d postgres
  READY=0
  for _ in $(seq 1 150); do
    if "${DC[@]}" exec -T postgres pg_isready -U "${PG_SUPERUSER:-zhijing}" -d "${PG_DATABASE:-zhijing}" >/dev/null 2>&1; then
      READY=1
      break
    fi
    sleep 2
  done
  [[ $READY -eq 1 ]] || die "恢复后 postgres 未就绪：docker compose logs postgres 查看回放进度"
  # 恢复期会先接受只读连接，再做提升检查点；要等到 pg_is_in_recovery() = f 才算真正可写
  IN_RECOVERY=""
  for _ in $(seq 1 60); do
    IN_RECOVERY="$("${DC[@]}" exec -T postgres psql -U "${PG_SUPERUSER:-zhijing}" -d "${PG_DATABASE:-zhijing}" -Atc 'select pg_is_in_recovery()' 2>/dev/null || true)"
    [[ "$IN_RECOVERY" == "f" ]] && break
    sleep 1
  done
  [[ "$IN_RECOVERY" == "f" ]] || die "postgres 仍在恢复中（pg_is_in_recovery = ${IN_RECOVERY:-未知}）：查看 docker compose logs postgres"
else
  "${DC[@]}" up -d --wait postgres redis storage
  info "恢复数据库"
  "${DC[@]}" exec -T postgres pg_restore -U "${PG_SUPERUSER:-zhijing}" -d "${PG_DATABASE:-zhijing}" \
    --clean --if-exists --single-transaction --exit-on-error < "$DUMP"
fi

if [[ $OBJECTS -eq 1 ]]; then
  info "恢复对象存储"
  "${DC[@]}" run --rm -T tools sync /backups/objects "zj:${S3_BUCKET:-zhijing}"
fi

info "启动服务"
"${DC[@]}" up -d --wait
wait_ready || die "恢复后 api 未就绪：docker compose logs api 查看原因"
ok "恢复完成"
