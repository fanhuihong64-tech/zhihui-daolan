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
