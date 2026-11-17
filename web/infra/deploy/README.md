# 知径部署包（单机 Docker Compose）

SaaS 首个节点与客户私有化共用这一个目录，差别只在 `.env`（`DEPLOY_MODE`、许可证）。发布时整个目录随 GitHub Release 附带。
完整说明（端口、资源建议、监控指标、备份恢复、回滚）见仓库 `docs/部署与运维.md`。

```
compose.yml        admin（Caddy + 后台静态站点）· h5（扫码带走手机页）· api · postgres（PostGIS + pgvector）· redis · storage（Silo，S3 协议）
compose.alt.yml    双端口：.env 设置 ZJ_PUBLIC_PORT_ALT 时附加，把 443 同时发布到宿主机（scripts/*.sh 自动带上）
                   · gateway（--profile gateway）· tools（rclone，脚本内部用）
                   · tts-edge（--profile tts-edge，可选：Edge 朗读边车，免费 · 非官方接口；.env 设 TTS_EDGE_URL=http://tts-edge:8790）
                   · coturn（--profile turn，可选：现场求助通话的自建 TURN 中继；.env 填 TURN_SECRET、TURN_REALM、TURN_URLS，见 docs/现场求助与通话.md）
.env.example       环境变量模板（不含任何真实密钥）
scripts/
  install.sh       首次安装（可重复执行）：生成密钥 → 迁移 → 建首个客户与管理员 →（可选）导入数据集 → 启动
  backup.sh        数据库全量 + 对象存储镜像，可选 --base 物理备份（PITR），可推异地
  restore.sh       从 dump 恢复；--pitr 用基础备份 + WAL（*.gz）恢复到指定时刻
  upgrade.sh       备份 → 拉新镜像 → 迁移 → 切换，失败自动回到上一版本
  rollback.sh      按标签回滚
```

WAL 归档由 postgres 镜像里的 `zj-wal-archive.sh` 持续写入 `backups/wal/*.gz`（15 分钟一段），基础备份 + 这些 `.gz` 才能做时间点恢复；步骤见 [docs/部署与运维.md](../../../docs/部署与运维.md) §7。

最短路径：

```bash
cp .env.example .env            # 填 ZJ_VERSION、ZJ_SITE_ADDRESS、ZJ_PUBLIC_PORT、BOOTSTRAP_*；私有化再填 LICENSE_PUBLIC_KEY
mkdir -p license && cp /path/to/license.json license/   # 私有化
scripts/install.sh --new-seed  # 全新平台：生成内容包签名种子；其他留空密钥自动生成。已有平台去掉 --new-seed 并沿用原种子（脚本缺种子会报错退出）
```

## 讲解音频：Edge 朗读边车（可选）

```bash
docker compose --profile tts-edge up -d tts-edge   # .env 里 TTS_EDGE_URL=http://tts-edge:8790，再重启 api
```

它用的是非官方接口，微软改协议时合成会失败：重建镜像 `docker compose build --no-cache tts-edge`（源码仓库里）或升级到新版本的 `zhijing-tts-edge` 镜像即可，api 不用动。详见 `web/services/tts-edge/README.md`。
