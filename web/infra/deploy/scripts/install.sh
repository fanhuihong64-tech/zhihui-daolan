#!/usr/bin/env bash
# 首次安装（也可重复执行，幂等）：
#   scripts/install.sh [--build] [--dataset <import 目录下的数据集子目录>] [--new-seed]
#   --new-seed：.env 缺内容包签名种子时生成新种子；只有全新平台才用，已有平台必须沿用已有种子（见 common.sh）。
# 步骤：生成缺失的密钥 → 校验许可证（私有化）→ 拉取镜像 → 起数据库/缓存/对象存储 → 建桶 →
#       迁移 → 建首个客户与管理员 → （可选）导入数据集 → 起全部服务并等待就绪。
source "$(dirname "$0")/common.sh"

BUILD=0
DATASET=""
ALLOW_NEW_PACKAGE_SEED=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --build) BUILD=1 ;;
    --dataset) DATASET="${2:?--dataset 需要目录名}"; shift ;;
    --new-seed) ALLOW_NEW_PACKAGE_SEED=1 ;;
    *) die "未知参数 $1" ;;
  esac
  shift
done
export ALLOW_NEW_PACKAGE_SEED

if [[ ! -f .env ]]; then
  cp .env.example .env
  chmod 600 .env
  info "已生成 .env，请填写 ZJ_VERSION、ADMIN_URL、首个客户信息后重新运行"
  exit 0
fi
chmod 600 .env
load_env

# 留空的密钥自动生成（只写一次；之后以 .env 为准）
for key in AUTH_SECRET PG_SUPERUSER_PASSWORD PG_APP_PASSWORD PG_RELAY_PASSWORD REDIS_PASSWORD S3_SECRET_KEY; do
  if [[ -z "${!key:-}" ]]; then
    set_env "$key" "$(random_secret 32)"
    info "已生成 $key"
  fi
done
# 设备令牌密钥对（Ed25519）：api 用私钥签发、网关用公钥验签；只生成一次，换密钥要同时换 api 与网关（见 docs/部署与运维.md）
if [[ -z "${DEVICE_TOKEN_PRIVATE_KEY:-}" ]]; then
  pem="$(openssl genpkey -algorithm ed25519)"
  pub="$(printf '%s\n' "$pem" | openssl pkey -pubout -outform DER | tail -c 32 | base64 | tr '+/' '-_' | tr -d '=\n')"
  set_env DEVICE_TOKEN_PRIVATE_KEY "$(printf '%s\n' "$pem" | base64 | tr -d '\n')"
  set_env GATEWAY_TOKEN_PUBLIC_KEYS "${DEVICE_TOKEN_KID:-k1}:${pub}"
  info "已生成设备令牌密钥对"
fi
ensure_package_signing_seed
GENERATED_ADMIN_PASSWORD=""
if [[ -n "${BOOTSTRAP_ADMIN:-}" && -z "${BOOTSTRAP_ADMIN_PASSWORD:-}" ]]; then
  GENERATED_ADMIN_PASSWORD="Zj-$(random_secret 9)"
  set_env BOOTSTRAP_ADMIN_PASSWORD "$GENERATED_ADMIN_PASSWORD"
fi
load_env

[[ -n "${ZJ_VERSION:-}" ]] || die ".env 里 ZJ_VERSION 为空（要部署的版本标签，例如 ZJ1.0.4）"
[[ -n "${ZJ_SITE_ADDRESS:-}" ]] || die ".env 里 ZJ_SITE_ADDRESS 为空（协议 + 域名/IP，例如 https://zj.example.com）"
[[ "$ZJ_SITE_ADDRESS" =~ ^https?://[^/]+$ ]] || die ".env 里 ZJ_SITE_ADDRESS 要写成 协议://域名或IP，不带结尾斜杠（例如 https://zj.example.com）"
[[ ! "$ZJ_SITE_ADDRESS" =~ :[0-9]+$ ]] || die ".env 里 ZJ_SITE_ADDRESS 不要带端口（端口由 ZJ_PUBLIC_PORT 控制）"
[[ "${ZJ_PUBLIC_PORT:-}" == "8443" || "${ZJ_PUBLIC_PORT:-}" == "443" ]] ||
  die ".env 里 ZJ_PUBLIC_PORT 只能是 8443（现在）或 443（备案后）"
if [[ -n "${ZJ_PUBLIC_PORT_ALT:-}" ]]; then
  [[ "$ZJ_PUBLIC_PORT_ALT" == "8443" || "$ZJ_PUBLIC_PORT_ALT" == "443" ]] ||
    die ".env 里 ZJ_PUBLIC_PORT_ALT 只能是 8443 或 443（或留空）"
  [[ "$ZJ_PUBLIC_PORT_ALT" != "$ZJ_PUBLIC_PORT" ]] || die "ZJ_PUBLIC_PORT_ALT 不能与 ZJ_PUBLIC_PORT 相同"
fi
# 后台链接、邀请与设备二维码都从 ADMIN_URL 读。留空时由 compose 按 <ZJ_SITE_ADDRESS>:<ZJ_PUBLIC_PORT> 现算，
# 这里只在安装结束提示里推导一份，不写回 .env——写回去改端口后链接会留在旧端口
ADMIN_URL="${ADMIN_URL:-${ZJ_SITE_ADDRESS%/}:${ZJ_PUBLIC_PORT}}"
if [[ "${DEPLOY_MODE:-saas}" == "private" ]]; then
  [[ -f license/license.json ]] || die "私有化部署需要许可证：放到 $DEPLOY_DIR/license/license.json"
  [[ -n "${LICENSE_PUBLIC_KEY:-}" ]] || die "私有化部署需要 LICENSE_PUBLIC_KEY（随许可证提供）"
fi

mkdir -p "${ZJ_BACKUP_DIR:-./backups}" "${ZJ_IMPORT_DIR:-./import}" license
"${DC[@]}" config --quiet

if [[ $BUILD -eq 1 ]]; then
  info "本地构建镜像（源码仓库内）"
  "${DC[@]}" build
else
  info "拉取镜像 $ZJ_VERSION"
  "${DC[@]}" pull --ignore-buildable 2>/dev/null || "${DC[@]}" pull
fi

info "启动 PostgreSQL、Redis、对象存储"
"${DC[@]}" up -d --wait postgres redis storage
# WAL 归档与备份目录归 postgres 用户
"${DC[@]}" exec -T postgres bash -c 'install -d -o postgres -g postgres /backups/wal /backups/db /backups/base'

info "确保对象存储桶 ${S3_BUCKET:-zhijing}"
"${DC[@]}" run --rm -T tools mkdir "zj:${S3_BUCKET:-zhijing}"

info "数据库迁移"
db_cli setup --no-seed

TENANT_ID=""
if [[ -n "${BOOTSTRAP_TENANT_NAME:-}" ]]; then
  [[ -n "${BOOTSTRAP_TENANT_SLUG:-}" && -n "${BOOTSTRAP_ADMIN:-}" ]] ||
    die "建首个客户需要 BOOTSTRAP_TENANT_SLUG 与 BOOTSTRAP_ADMIN"
  out="$("${DC[@]}" run --rm --no-deps -T -e BOOTSTRAP_ADMIN_PASSWORD api \
    node /app/packages/db/src/cli.ts bootstrap \
    --tenant-name "$BOOTSTRAP_TENANT_NAME" --tenant-slug "$BOOTSTRAP_TENANT_SLUG" \
    --admin "$BOOTSTRAP_ADMIN" --features "${BOOTSTRAP_FEATURES:-}" \
    ${BOOTSTRAP_PLATFORM_ADMIN:+--platform-admin "$BOOTSTRAP_PLATFORM_ADMIN"})"
  echo "$out"
  TENANT_ID="$(echo "$out" | grep -oE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | head -1)"
elif [[ -n "${BOOTSTRAP_PLATFORM_ADMIN:-}" ]]; then
  # 只建平台方（已有客户的升级场景）：已有账号不改密码
  "${DC[@]}" run --rm --no-deps -T -e BOOTSTRAP_ADMIN_PASSWORD api \
    node /app/packages/db/src/cli.ts bootstrap --platform-admin "$BOOTSTRAP_PLATFORM_ADMIN"
fi

if [[ -n "$DATASET" ]]; then
  [[ -n "$TENANT_ID" ]] || die "导入数据集需要先建首个客户（BOOTSTRAP_TENANT_*）"
  [[ -d "${ZJ_IMPORT_DIR:-./import}/$DATASET" ]] || die "找不到数据集目录 ${ZJ_IMPORT_DIR:-./import}/$DATASET"
  info "导入数据集 $DATASET → 客户 $TENANT_ID"
  "${DC[@]}" run --rm --no-deps -T api node /app/tools/dataset-import/src/main.ts \
    "/import/$DATASET" --tenant "$TENANT_ID" \
    --tenant-name "$BOOTSTRAP_TENANT_NAME" --tenant-slug "$BOOTSTRAP_TENANT_SLUG"
fi

info "启动全部服务"
"${DC[@]}" up -d --wait
wait_ready || die "api 未就绪：docker compose logs api 查看原因"
echo "$ZJ_VERSION" > .deployed-version
ok "安装完成：$ZJ_VERSION，访问 $ADMIN_URL"
if [[ -n "$GENERATED_ADMIN_PASSWORD" ]]; then
  echo "  管理员 $BOOTSTRAP_ADMIN 的初始密码：$GENERATED_ADMIN_PASSWORD"
  echo "  （只显示这一次；已写入 .env 的 BOOTSTRAP_ADMIN_PASSWORD，登录改密后请从 .env 删除）"
fi
