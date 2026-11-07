# 知径 PostgreSQL：官方 postgres 18 + PostGIS 3 + pgvector（一库三用：业务、空间、向量）
# 官方镜像已配置 apt.postgresql.org 源，扩展包与服务器主版本严格对应；amd64 / arm64 都可构建。
FROM postgres:18.6-trixie

RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
      "postgresql-${PG_MAJOR}-postgis-3" \
      "postgresql-${PG_MAJOR}-pgvector"; \
    rm -rf /var/lib/apt/lists/*

LABEL org.opencontainers.image.title="zhijing-postgres" \
      org.opencontainers.image.description="PostgreSQL 18 + PostGIS 3 + pgvector"
