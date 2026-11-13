#!/usr/bin/env bash
# 各脚本共用：定位部署目录、读 .env、compose 命令与小工具。由其他脚本 source，不单独运行。
set -euo pipefail

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DEPLOY_DIR"

die() { echo "✗ $*" >&2; exit 1; }
info() { echo "› $*"; }
ok() { echo "✓ $*"; }

command -v docker >/dev/null || die "需要 Docker（含 compose 插件）"
docker compose version >/dev/null 2>&1 || die "需要 docker compose v2 插件"

DC=(docker compose --env-file .env -f compose.yml)

load_env() {
  [[ -f .env ]] || die "缺少 .env：先运行 scripts/install.sh，或 cp .env.example .env 后填写"
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
  # 双端口：ZJ_PUBLIC_PORT_ALT 非空时追加 compose.alt.yml（把 443 发布到宿主机）
  DC=(docker compose --env-file .env -f compose.yml)
  if [[ -n "${ZJ_PUBLIC_PORT_ALT:-}" ]]; then
    [[ -f compose.alt.yml ]] || die "缺少 compose.alt.yml（ZJ_PUBLIC_PORT_ALT 已设置，双端口需要它）"
    DC+=(-f compose.alt.yml)
  fi
}

# 改 .env 里一个键（不存在就追加）；值里不允许换行
set_env() {
  local key="$1" value="$2"
  if grep -qE "^${key}=" .env; then
    local escaped
    escaped="$(printf '%s' "$value" | sed -e 's/[\/&|]/\\&/g')"
    sed -i "s|^${key}=.*|${key}=${escaped}|" .env
  else
    printf '%s=%s\n' "$key" "$value" >> .env
  fi
}

random_secret() { openssl rand -hex "${1:-24}"; }

wait_ready() {
  local url="http://127.0.0.1:${ZJ_API_PORT:-3000}/readyz"
  for _ in $(seq 1 60); do
    if curl -fsS -o /dev/null "$url"; then return 0; fi
    sleep 2
  done
  curl -sS "$url" || true
  return 1
}

db_cli() { "${DC[@]}" run --rm --no-deps -T api node /app/packages/db/src/cli.ts "$@"; }

# 内容包签名种子（Ed25519 私钥种子，32 字节 base64）：「发布」用它给内容包签名，缺了发布接口返回「服务暂时不可用」。
# 种子就是平台的发布身份：已装终端只信任由它推出的公钥。缺失时绝不自动生成新种子——
# 那等于悄悄换了发布身份，下一次发布全场终端验签失败。只能沿用平台已有的种子填回 .env；
# 只有全新平台（从未发布过）才显式加 --new-seed 生成（调用方脚本把 ALLOW_NEW_PACKAGE_SEED 置 1）。
ensure_package_signing_seed() {
  if [[ -n "${ZJ_PACKAGE_SIGNING_SEED:-}" ]]; then
    return 0
  fi
  if [[ "${ALLOW_NEW_PACKAGE_SEED:-0}" != "1" ]]; then
    die "缺少内容包签名种子 ZJ_PACKAGE_SIGNING_SEED：请沿用平台已有的发布种子填入 .env 后重新运行（换种子会让已装终端全部验签失败）；只有全新平台、从未发布过，才加 --new-seed 重新运行生成新种子"
  fi
  set_env ZJ_PACKAGE_SIGNING_SEED "$(openssl rand -base64 32)"
  info "已生成内容包签名种子 ZJ_PACKAGE_SIGNING_SEED（--new-seed）"
  load_env
}
