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
pnpm db:setup           # 建应用账号 → 迁移到最新 → 演示租户 + 25 个示例项目（可重复执行）
pnpm --filter @zhijing/api dev   # API：http://localhost:3000（/readyz 应返回 postgres、redis 都 ok）
```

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
pnpm build         # 构建全部包与应用

pnpm db:migrate         # 迁移到最新（--to <tag>）
pnpm db:rollback        # 回退最近一条（--steps N / --to <tag> / --all）
pnpm db:status          # 迁移状态
pnpm db:seed            # 只写演示数据
pnpm db:check-rollback  # 临时库上验证"升级 → 回退 → 再升级"（CI 必跑）
```

`pnpm dev`（迁移 + 种子 + 并行启动 api 与 admin）在 D8 后台外壳就位后接入。数据库约定、新增迁移的步骤见 [packages/db](packages/db/README.md)，多租户设计见 [ADR-005](../docs/adr/ADR-005-多租户与RLS.md)。

## 新增一个接口

1. 在 `packages/contract/src/api/<模块>.ts` 写契约（权限点、路由、错误、入参出参），见 [contract README](packages/contract/README.md)。
2. `pnpm gen`，提交生成物（CI 会检查契约漂移）。
3. 在 `apps/api/src/modules/<模块>/` 实现；前端通过 `@zhijing/sdk` 直接获得类型安全调用。

## 目录

- `apps/` 可运行的应用：api（已启用）、admin（D8）、gateway（M1）、mobile（M5）、vision（M2）
- `packages/` 共享包
  - `config` 共享 tsconfig 与 Vitest 配置
  - `core` UUIDv7、Result、游标分页、幂等键
  - `contract` 单一契约源（Zod 4 + oRPC）：实体、接口、错误目录、事件、权限点、设备协议
  - `sdk` 类型安全客户端 + 生成的 OpenAPI 3.1 / JSON Schema
  - `db` Drizzle schema、可回退迁移、RLS 多租户、Outbox、pg-boss 队列、种子数据
  - `tokens` 墨白设计 token 唯一源（三层：原始值 → 语义 → 组件）→ CSS 变量（浅/深/跟随系统/减弱动效）、Tailwind 4 @theme、TS、JSON、Kotlin
  - `fonts` Geist / Geist Mono + 思源黑体常用汉字子集（woff2 与 @font-face，子集化脚本需 Python + fonttools）
  - `motion` 动效预设（Motion 14 的 transition / variants，含减弱动效降级）
  - ui、icons、i18n、renderer 按计划陆续加入
- `infra/` 部署：`docker/postgres`（PG18 + PostGIS + pgvector 镜像）、`compose/dev.yml`（本地依赖）；私有化 compose 与安装/备份/升级/回滚脚本于 D9 加入
- `tools/codegen` 契约 → OpenAPI / JSON Schema（Go / Kotlin 于 M1 接入）

设计系统的决策与配色定稿见 [ADR-004](../docs/adr/ADR-004-墨白设计系统与token三层.md)；改色值的步骤见 [tokens README](packages/tokens/README.md)。

## 提交规范

提交说明格式 `类型(范围): 一句话`，正文写原因与影响；PR 上由 commit-lint 检查。详见 [版本与发布规范](../docs/版本与发布规范.md)。

详见 [M0 实施计划](../docs/M0-实施计划.md)。
