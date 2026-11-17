# 基础设施（web/infra）

| 目录 | 是什么 |
|---|---|
| `compose/dev.yml` | 本地开发依赖：PostgreSQL 18、Redis 8、对象存储、Mailpit |
| `docker/` | 生产镜像（postgres / api / admin / gateway / h5） |
| `deploy/` | 单机 Docker Compose 部署包：compose、`.env.example`、安装/升级/回滚/备份/恢复脚本 |
