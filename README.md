# 知径 Zhijing

智慧标识导览：云端后台 + 安卓大屏终端。在后台把一个场所讲清楚，所有屏幕自己就会了。

- 终端零操作：装上 App → 联网 → 设备码或扫码 → 后台激活，即用
- 先建后装、换机不换配置：项目与设备位可在硬件到货前建好
- 一切远程下达，下发完断网照样运行
- AI 能力可插拔、默认关闭（当前搁置）

当前版本 **ZJ1.0.3**，一期已完结，二期进行中。

## 分期路线

- **一期**：已完结（ZJ1.0 → ZJ1.0.3）。
- **二期（进行中）**：设计统一、后台看得懂、编辑效率、大屏体验、加分项。
- **三期**：底图 2D / 2.5D / 3D 与自研图显引擎、后台零学习、数据来往（导入导出 / 对接）、App 体验跃升。

## 版本规则

- 对外版本号写 `ZJ主.次[.修补]`（如 `ZJ1.0.3`），git 标签同名、打附注标签。
- `web/` 各 `package.json` 的 `version` 写不带前缀的 `1.0.3`；界面展示时统一转成 `ZJ1.0.3`。
- 安卓 `versionName` 就是 `ZJ1.0.3`；`versionCode` = 主×1,000,000 + 次×10,000 + 修补×100 + 构建序号，只增不减。
- 发版只在 Actions 页手动触发 `release` 并输入同一个标签，任何推送都不会发版。
- 细则见 [版本与发布规范](docs/版本与发布规范.md)。

## 目录

- `android/`：安卓大屏终端（Kotlin + Compose，竖横屏、离线导览、远程指令）。
- `web/apps/`：可运行的应用——`admin` 后台网站、`api` 业务接口、`gateway` 设备网关、`h5` 扫码带走手机页。
- `web/packages/`：共享包——契约、数据库、设计 token、组件库、内容包、SDK 等。
- `docs/`：产品、部署、内容包、路网等文档；已完结的里程碑计划在 `docs/历史/`。

## 快速开始

### 后台（`web/`）

需要 Node 26、pnpm 12、Docker（含 compose）。

```bash
cd web
pnpm install
cp .env.example .env    # 填开发管理员账号与测试用密码，不要用真实口令
pnpm dev:infra          # PostgreSQL 18 / Redis 8 / 对象存储 / Mailpit
pnpm db:setup           # 建账号、迁移到最新、演示租户与开发管理员
pnpm --filter @zhijing/api dev
pnpm --filter @zhijing/admin dev
```

访问方式、常用命令与测试说明见 [web/README.md](web/README.md)。

### 安卓（`android/`）

需要 JDK 17 及以上、Android SDK（compileSdk 37 / targetSdk 36 / minSdk 28）。

```bash
cd android
./gradlew :core:test
./gradlew :app:assembleDebug
```

产物在 `android/app/build/outputs/apk/`。release 需要正式签名与内容包公钥，见 [android/README.md](android/README.md)。

## 文档

- [版本与发布规范](docs/版本与发布规范.md)
- [部署与运维](docs/部署与运维.md)
- [内容包格式](docs/内容包格式.md)
- [路网与寻路](docs/路网与寻路.md)
- [终端体验设计](docs/终端体验设计.md)
- [多语言与语音](docs/多语言与语音.md)
- [现场求助与通话](docs/现场求助与通话.md)
- [性能基线](docs/性能基线.md)
- [AI 框架](docs/AI%20框架.md)（可插拔、默认关闭）
- [协作约定](docs/协作约定.md)
- [架构决策记录 ADR](docs/adr/)
- [历史文档](docs/历史/)（M0–M3 实施计划、产品与架构总纲 v1.0、App 适配清单）
- [更新日志 CHANGELOG](CHANGELOG.md)

私有仓库，未经授权禁止外传。
