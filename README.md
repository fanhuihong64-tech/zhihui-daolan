# 知径 Zhijing

智慧标识导览：云端后台 + 安卓大屏终端。在后台把一个场所讲清楚，现场所有屏幕自己就会了。

- 终端零操作：装上 App → 联网 → 设备码或扫码 → 后台激活，即用
- 先建后装、换机不换配置：项目与设备位可在硬件到货前建好
- 一切远程下达，下发完断网照样运行
- AI 能力可插拔、默认关闭（当前搁置）

当前后台版本 **ZJ1.0.4**；一期（核心导览）与二期（单位/项目分离、扫码激活、路网增量、批量语音、撤销记录、类型多语言等）已上线，三期进行中。

## 产品原则（改界面、改流程前先看这几条）

1. **终端零操作**：安卓端除了联网，人不需要碰任何设置。
2. **先建后装**：项目、点位、设备位、激活码可以在硬件生产之前就建好，硬件到了一扫即用。
3. **换机不换配置**：配置属于「设备位」，不属于某块硬件；换机输入原激活码即可恢复。
4. **草稿 → 发布**：后台改动先进草稿，发布前能看到差异和影响范围，发布后可回滚。
5. **断网是常态**：终端以离线为默认状态设计，联网只是同步一下。
6. **AI 先做，人来确认**：能自动生成的不让人填；AI 的写操作都要经过人确认。
7. **一次只让人做一个决定**：界面不堆字段，按任务流引导，默认值永远是最可能的那个。

## 目录地图

| 目录 | 是什么 |
|---|---|
| `web/` | 后台网站、业务 API、设备网关、扫码带走 H5 与共享包（pnpm monorepo） |
| `web/apps/` | 可运行的应用：`admin` 后台网站、`api` 业务接口、`gateway` 设备网关、`h5` 扫码带走手机页 |
| `web/packages/` | 共享包：契约、数据库、设计 token、组件库、内容包、SDK、字体等 |
| `web/services/` | 可选边车服务（`tts-edge` 讲解音频合成） |
| `web/tools/` | 开发与运维工具：契约代码生成、数据集导入、内容包打包、设备模拟、性能测速、字形生成、样式守门 |
| `web/infra/` | 本地依赖 compose（`compose/dev.yml`）、镜像（`docker/`）与单机部署包（`deploy/`） |
| `android/` | 安卓大屏终端（Kotlin + Compose，竖横屏、离线导览、远程指令） |
| `docs/` | 设计、格式、部署、路网、多语言等现行文档；架构决策在 `docs/adr/`，预研在 `docs/研究/` |
| `CHANGELOG.md` | 每个对外版本的改动说明 |

## 起开发环境

后台（Node 26、pnpm 12、Docker）：

```bash
cd web
pnpm install
cp .env.example .env    # 填开发管理员账号与测试用密码，不要用真实口令
pnpm dev:infra          # PostgreSQL 18 / Redis 8 / 对象存储 / Mailpit
pnpm db:setup           # 建账号、迁移到最新、演示租户与开发管理员
pnpm dev                # 并行起 api（:3000）与 admin（:5173）
```

安卓（JDK 17+、Android SDK 37）：

```bash
cd android
./gradlew :core:test
./gradlew :app:assembleDebug
```

访问方式、常用命令与测试说明见 [web/README.md](web/README.md)；终端构建、装机与配网见 [android/README.md](android/README.md)。

## 部署

单机 Docker Compose，部署包在 `web/infra/deploy/`。首次安装、端口与备案切换、备份恢复、升级回滚、监控与巡检见 [docs/部署与运维.md](docs/部署与运维.md)。

```bash
cd web/infra/deploy
cp .env.example .env     # 填 ZJ_VERSION、ZJ_SITE_ADDRESS、ZJ_PUBLIC_PORT、BOOTSTRAP_*
scripts/install.sh --new-seed   # 全新平台；已有平台去掉 --new-seed 并沿用原签名种子
```

## 版本与分支

- 对外版本号 `ZJ主.次[.修补]`（如 `ZJ1.0.4`），后台与安卓同一次发布共用一个号；git 标签同名。
- 唯一来源是 `web/package.json` 的 `version`；安卓 `versionName` / `versionCode` 见 `android/app/build.gradle.kts`。
- 分支：`dev` 主开发线，`main` 发布线；开发者分支 `kimi/*`、`muse/*`、`zcode/*` 验收后 `--no-ff` 合入 `dev`。
- 发版在 Actions 页手动触发 `release` 并填入标签，推送不会发版。

细则见 [docs/版本与发布规范.md](docs/版本与发布规范.md)，多人协作约定见 [docs/协作约定.md](docs/协作约定.md)。

## 文档索引

- [版本与发布规范](docs/版本与发布规范.md)：版本号、CHANGELOG、标签、回滚、APK 签名
- [部署与运维](docs/部署与运维.md)：安装、端口、监控、备份恢复（含 WAL 时间点恢复）、升级回滚、健康巡检
- [内容包格式](docs/内容包格式.md)：签名清单、差分、双槽切换、各版新增字段
- [路网与寻路](docs/路网与寻路.md)：画路、成网、A\*、预计算路线、自动重算
- [终端体验设计](docs/终端体验设计.md)：竖横屏流程、自适应、地图与导航、渲染与定制
- [多语言与语音](docs/多语言与语音.md)：介绍表导入、TTS、发布离线、实时翻译、常用短语
- [现场求助与通话](docs/现场求助与通话.md)：终端能力档位、后台处理、TURN 部署
- [性能基线](docs/性能基线.md)：设备网关长连接实测
- [AI 框架](docs/AI%20框架.md)：可插拔、默认关闭
- [架构决策记录 ADR](docs/adr/)：模块化单体、契约源、PG 一库三用、墨白 token、多租户 RLS、SSE、知识库检索、平台汇总
- [底图 2.5D 预研](docs/研究/底图引擎预研.md)
- [更新日志 CHANGELOG](CHANGELOG.md)

私有仓库，未经授权禁止外传。
