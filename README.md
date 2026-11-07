# 知径 Zhijing

新一代 AI 原生智慧标识导览平台：自研「灵枢引擎」云端后台 + 零配置安卓终端。

> 在后台把一个场所讲清楚，所有屏幕自己就会了。

- 终端零操作：装上 App → 联网 → 设备码 → 后台激活，即用
- 先建后装、换机不换配置：项目与设备位可在硬件到货前建好，自动生成激活码
- 一切远程下达，下达完断网照样运行
- AI 贯穿建图、内容、问路、运营、运维

## 目录
- `web/` 后台端（后台网站 + 服务端）
- `android/` 安卓终端
- `docs/` 项目文档

## 文档
- [产品与架构总纲](docs/产品与架构总纲.md)
- [版本与发布规范](docs/版本与发布规范.md)
- [M0 基座实施计划](docs/M0-实施计划.md)
- [M1 设备闭环实施计划](docs/M1-实施计划.md)
- [M2 空间与内容实施计划](docs/M2-实施计划.md)（进行中：空间编辑器与点位已在 dev）
- [部署与运维](docs/部署与运维.md)（SaaS 与私有化、端口、监控指标、备份恢复、升级回滚）
- [安卓导览终端体验设计](docs/终端体验设计.md)
- [多语言与语音 功能设计](docs/多语言与语音.md)
- [架构决策记录 ADR](docs/adr/)
- [更新日志 CHANGELOG](CHANGELOG.md)

## 快速开始（本地，需 Node 26、pnpm 12、Docker）
```bash
cd web && pnpm install && cp .env.example .env   # 在 .env 填 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD
pnpm dev:infra && pnpm db:setup                  # 起 PG 18 / Redis / 对象存储，迁移并建演示租户与开发管理员
pnpm dev                                         # API http://localhost:3000，后台 http://localhost:5173/login
```
导入示例项目、端口与常用命令见 [web/README.md](web/README.md)；生产部署见《部署与运维》。

## 当前状态
**v0.3.0 · M1 设备闭环**（2026-11-08，预发布）：设备协议与两种激活路径（终端设备码 → 后台认领；后台激活码 → 终端输入）、每台独立密钥的设备凭据与吊销、Go 设备网关长连接（单节点实测 3900 连接、指令 P99 1.3 ms）、远程重启 / 截屏 / 音量 / 亮度 / 开关屏 / 定时开关机与回执、后台设备页、安卓激活客户端（Kiosk、看门狗、配网）。真机验证与万连接实测待做。
上一版 v0.2.0 · M0 基座。下一步 M2：空间、点位与地图瓦片。变更明细与已知问题见 [CHANGELOG](CHANGELOG.md)；每个版本的镜像、部署包与 APK 在 GitHub Releases。

私有仓库，未经授权禁止外传。
