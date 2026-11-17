# 本地依赖（compose/dev.yml）

`pnpm dev:infra` 用它起 PostgreSQL 18（PostGIS + pgvector）、Redis 8、对象存储（Silo）与 Mailpit，并等健康检查通过。端口冲突时用 `.env` 的 `ZJ_PG_PORT`、`ZJ_REDIS_PORT` 等覆盖；`pnpm dev:infra:down` 停止，数据留在 Docker 卷里。
