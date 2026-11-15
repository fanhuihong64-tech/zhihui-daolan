# 知径 · 后台端（web）

后台网站、业务 API、设备网关与共享包，pnpm monorepo（Turborepo 编排）。

## 环境

- Node.js 26（见 `.nvmrc`）
- pnpm 12（版本锁在 `package.json` 的 `packageManager`；`corepack enable` 或 `npm i -g pnpm@12` 均可）
- Docker（含 compose v2）：本地起 PostgreSQL 18（PostGIS + pgvector）、Redis 8、对象存储、Mailpit

## 本地启动（都在 `web/` 下执行）

```bash
pnpm install
cp .env.example .env    # 可选：默认值已与 compose 一致，不建 .env 也能跑
pnpm dev:infra          # 起 PostgreSQL 18(PostGIS+pgvector)、Redis 8、对象存储(S3)、Mailpit，等到健康检查通过
pnpm db:setup           # 建应用账号 → 迁移到最新 → 演示租户 → 开发管理员（账号密码取 .env 的 DEV_ADMIN_*；可重复执行）
pnpm dataset:import <数据集目录>  # 把真实项目（空间、底图、点位、道路、设备）导入演示租户，可重复执行
pnpm --filter @zhijing/api dev   # API：http://localhost:3000（/readyz 应返回 postgres、redis 都 ok）
pnpm --filter @zhijing/admin dev # 后台：http://localhost:5173/login，用 .env 里的开发管理员登录
```

开发环境也必须登录：先在 `.env` 填 `DEV_ADMIN_IDENTIFIER`（手机号或邮箱）与 `DEV_ADMIN_PASSWORD`（≥10 位，含大写、小写、
数字、符号中的三类），再跑 `pnpm db:setup`。找回密码与邀请成员的链接在开发环境写进 API 日志。

| 服务           | 地址                                               | 账号                                                                                 |
| -------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------ |
| PostgreSQL     | `localhost:5432/zhijing`                           | 管理 `zhijing/zhijing`；应用 `zhijing_app`、投递 `zhijing_relay`（由 db:setup 创建） |
| Redis          | `localhost:6379`                                   | —                                                                                    |
| 对象存储（S3） | API `localhost:9000`，控制台 http://localhost:9001 | `zhijing / zhijing-dev-secret`                                                       |
| Mailpit        | SMTP `localhost:1025`，网页 http://localhost:8025  | —                                                                                    |

端口冲突时在 `.env` 或命令行设 `ZJ_PG_PORT`、`ZJ_REDIS_PORT` 等（见 `infra/compose/dev.yml`），并同步改连接串。
`pnpm dev:infra:down` 停止（数据保留在 Docker 卷里）。不用 Docker 时，自备 PG 18（装 postgis 与 pgvector 扩展）与 Redis，改 `.env` 即可。

## 常用命令（都在 `web/` 下执行）

```bash
pnpm lint          # Biome 检查（格式 + 规则）；pnpm format 自动修复
pnpm typecheck     # TypeScript 7 strict 类型检查（会先构建上游包）
pnpm test          # Vitest 单元与集成测试（数据库测试需要 TEST_DATABASE_ADMIN_URL，见 .env.example）
pnpm gen           # 契约 → packages/sdk/openapi.json 与 json-schema/；设计 token → CSS / Tailwind / TS / JSON / Kotlin（生成物需提交）
pnpm build         # 构建全部包与应用（admin 构建后校验生产包不含 /_design）
pnpm lint:styles   # 样式守门（pnpm lint 已包含）：禁 Tailwind 任意值、裸色值、transition-all、hover:scale 等

pnpm db:migrate         # 迁移到最新（--to <tag>）
pnpm db:rollback        # 回退最近一条（--steps N / --to <tag> / --all）
pnpm db:status          # 迁移状态
pnpm db:seed            # 只确保演示租户存在
pnpm dataset:import <目录>  # 导入知径数据集（格式见 tools/dataset-import/README.md）
pnpm db:check-rollback  # 临时库上验证"升级 → 回退 → 再升级"（CI 必跑）
```

`pnpm dev`（并行启动 api 与 admin）已在仓库根脚本接好；首次仍先跑 `pnpm dev:infra` 与 `pnpm db:setup`。数据库约定、新增迁移的步骤见 [packages/db](packages/db/README.md)，多租户设计见 [ADR-005](../docs/adr/ADR-005-多租户与RLS.md)。

## 组件预览与端到端测试（admin）

```bash
cd apps/admin
pnpm dev                       # 开发服务器，组件预览页 http://localhost:5173/_design（仅开发环境）
pnpm build:design              # 带 /_design 的预览构建（输出 dist-design/，只给 e2e 与截图用）
pnpm test:e2e --grep @a11y     # 键盘可达性冒烟：Tab 顺序、⌘K、对话框、菜单、表格
pnpm test:e2e --grep @visual   # 视觉回归：375 / 820 / 1440 × 浅 / 深，比对 e2e/__screenshots__
pnpm test:e2e --grep @release  # 发布 → 下发到 device-sim → 差分 → 回滚（需 api、网关、ZJ_PACKAGE_SIGNING_SEED）
```

扫码带走手机页（`apps/h5`）：

```bash
cd apps/h5
pnpm dev                       # http://127.0.0.1:4473/t/<token>，/v1 代理到 ZJ_API_URL（默认 http://127.0.0.1:3000）
pnpm build                     # 产物 base 为 /t/，构建后检查首屏 < 60 KB gzip
pnpm test:e2e --grep @h5       # 终端身份生成短链 → 375 宽打开 → 路线图与讲解播放条（需 API、DEVICE_TOKEN_PRIVATE_KEY，以及 @routes / @devices / @release 留下的数据）
pnpm test:e2e --grep @voice-translate  # 常用短语页加载 → 导入预置 → 编辑一条 → 试听入口（需 API 与数据集项目；不依赖真实音频）
```

- 没有 Playwright 自带浏览器的机器（如 linux-arm64）可用 `PW_CHROMIUM_PATH=/usr/bin/chromium` 指向系统 Chromium，只跑 `@a11y`。
- **视觉回归**：基线只认 CI 生成的那一份（ubuntu x64 + Playwright Chromium），本地截图因字体栅格化差异不能当基线。
  更新基线：从功能分支切出 `ci/visual-baseline/<名字>` 推送，`visual-baseline` 工作流跑 `--update-snapshots=all`
  并把基线提交回该分支；确认差异图无误后把那条提交 cherry-pick 回功能分支。
- CI（`ci.yml`）默认不自动跑，在 Actions 页手动触发；`e2e` 任务跑键盘冒烟与视觉回归，失败时上传报告与差异图。

### D5–D6 与计划的偏离

- **按压缩放用 CSS**（`active:scale-(--zj-scale-press)`），不用 Motion 的 `whileTap`：Motion 的按压手势会在键盘
  Enter 时补发 pointerdown，叠加 Radix 触发器的键盘处理，菜单与弹出面板会"开了又关"。缩放值仍来自 token，减弱动效时为 1。
- **Radix 浮层进出场用 CSS keyframes**（`packages/ui/src/styles.css` 的 `zj-pop`），不用 Motion：Radix 按
  `data-state` 挂载/卸载，CSS 动画能被它的 Presence 等到播完再卸载，无需 AnimatePresence 包一层；曲线与时长同样取 token。对话框、抽屉、命令面板、通知与标签页指示仍用 Motion。
- **开关 48×24**（滑块 16），比常见 44×24 略宽，保证滑块位移 24px 落在 4px 栅格上。
- **新增 token**：`layout.*`（侧栏 240、图标栏 64、顶栏 56、底部导航 56、属性面板 400、对话框 480/640、
  命令面板 560、菜单 200、弹出面板 288、提示 240、通知 360、内容 1440）；悬停面 `surface.hover`、
  `surface.inverseHover`、`accent.fillHover`、`status.dangerFillHover` 及各按钮 `hoverBg`；
  原始色板补 `gray.200`、`cinnabar.600/700`、`crimson.700/800`；浅色两档阴影。

## 新增一个接口

1. 在 `packages/contract/src/api/<模块>.ts` 写契约（权限点、路由、错误、入参出参），见 [contract README](packages/contract/README.md)。
2. `pnpm gen`，提交生成物（CI 会检查契约漂移）。
3. 在 `apps/api/src/modules/<模块>/` 实现；前端通过 `@zhijing/sdk` 直接获得类型安全调用。

## 目录

- `apps/` 可运行的应用：api（已启用）、h5（扫码带走手机页，M3）、admin（D5–D6 最小壳 + `/_design` 组件预览页，外壳于 D8）、gateway（M1）、mobile（M5）、vision（M2）
- `packages/` 共享包
  - `config` 共享 tsconfig 与 Vitest 配置
  - `core` UUIDv7、Result、游标分页、幂等键、坐标系转换（BD-09 / GCJ-02 → WGS-84）与底图两角配准
  - `contract` 单一契约源（Zod 4 + oRPC）：实体、接口、错误目录、事件、权限点、设备协议
  - `sdk` 类型安全客户端 + 生成的 OpenAPI 3.1 / JSON Schema
  - `db` Drizzle schema、可回退迁移、RLS 多租户、Outbox、pg-boss 队列、演示租户与测试夹具
  - `storage` 对象存储抽象：文件系统驱动（本地开发，默认 `web/.data/objects`）与 S3 兼容驱动（SigV4，无第三方依赖），同一接口
  - `tokens` 墨白设计 token 唯一源（三层：原始值 → 语义 → 组件）→ CSS 变量（浅/深/跟随系统/减弱动效）、Tailwind 4 @theme、TS、JSON、Kotlin
  - `fonts` Geist / Geist Mono + 思源黑体常用汉字子集（woff2 与 @font-face，子集化脚本需 Python + fonttools）
  - `motion` 动效预设（Motion 14 的 transition / variants，含减弱动效降级）
  - `ui` 墨白组件库：Radix Primitives 只取行为，外观全自研，只用 token 类名
  - `icons` 品牌标「径印」：几何唯一来源、Logo 组件，生成 SVG / favicon / PWA / 安卓图标（PNG 用 `scripts/export-png.sh` 手动导出）
  - i18n、renderer 按计划陆续加入
- `infra/` 部署：`docker/`（postgres、api、admin、gateway 镜像）、`compose/dev.yml`（本地依赖）、`deploy/`（生产部署包：compose、`.env.example`、安装 / 备份 / 恢复 / 升级 / 回滚脚本，见 [docs/部署与运维.md](../docs/部署与运维.md)）
- `apps/gateway/` 设备网关（Go，M0 骨架，M1 启用）；api 可观测性在 `apps/api/src/observability/`（日志、指标、追踪），私有化许可证校验在 `apps/api/src/license/`
- `tools/codegen` 契约 → OpenAPI / JSON Schema（Go / Kotlin 于 M1 接入）
- `tools/dataset-import` 数据集导入：读数据集目录，幂等导入到指定租户，资源写入对象存储

设计系统的决策与配色定稿见 [ADR-004](../docs/adr/ADR-004-墨白设计系统与token三层.md)；改色值的步骤见 [tokens README](packages/tokens/README.md)。

## 提交规范

提交说明格式 `类型(范围): 一句话`，正文写原因与影响；PR 上由 commit-lint 检查。详见 [版本与发布规范](../docs/版本与发布规范.md)。

详见 [M0 实施计划](../docs/历史/M0-实施计划.md)。
