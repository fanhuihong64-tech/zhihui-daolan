# 生产镜像（web/infra/docker）

每个目录一个镜像，构建上下文都是 `web/`：`docker build -f infra/docker/<名字>/Dockerfile .`。部署时由 `deploy/compose.yml` 的 `build` 或 CI 发布到镜像仓库。

| 目录 | 镜像 |
|---|---|
| `admin/` | 后台静态站点 + Caddy（对外唯一入口） |
| `api/` | 业务 API，兼跑迁移、种子与数据集导入 |
| `gateway/` | 设备网关（Go） |
| `h5/` | 扫码带走静态页 + Caddy |
| `postgres/` | PostgreSQL 18 + PostGIS 3 + pgvector，含 WAL 归档与 PITR 助手 |
