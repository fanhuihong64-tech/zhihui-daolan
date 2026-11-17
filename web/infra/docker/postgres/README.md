# postgres 镜像

官方 `postgres:18` + PostGIS 3 + pgvector，一库承担业务、空间与向量数据。镜像里另有两个脚本：

- `/usr/local/bin/zj-wal-archive.sh`：`archive_command` 调用，把 WAL 压缩进 `/backups/wal/*.gz`（先写 `.part` 再原子改名，重复归档内容一致返回 0）。
- `/usr/local/bin/zj-pitr-restore.sh`：`deploy/scripts/restore.sh --pitr` 调用，用基础备份 + WAL 重建数据目录。

WAL 默认值与恢复步骤见 [docs/部署与运维.md](../../../../docs/部署与运维.md) §7。
