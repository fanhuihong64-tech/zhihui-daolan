# 知径 · 后台端（web）

后台网站、业务 API、设备网关与共享包，pnpm monorepo（Turborepo 编排）。

## 环境

- Node.js 26（见 `.nvmrc`）
- pnpm 12（版本锁在 `package.json` 的 `packageManager`；`corepack enable` 或 `npm i -g pnpm@12` 均可）

## 常用命令（都在 `web/` 下执行）

```bash
pnpm install       # 安装依赖
pnpm lint          # Biome 检查（格式 + 规则）；pnpm format 自动修复
pnpm typecheck     # TypeScript 7 strict 类型检查（会先构建上游包）
pnpm test          # Vitest 单元与集成测试
pnpm gen           # 契约 → packages/sdk/openapi.json 与 json-schema/（生成物需提交）
pnpm build         # 构建全部包与应用
pnpm --filter @zhijing/api dev   # 启动 API（热更新，http://localhost:3000）
```

以下命令随后续里程碑接入：

```bash
pnpm dev:infra     # 本地依赖：PostgreSQL、Redis、MinIO、Mailpit（D3）
pnpm dev           # 迁移 + 种子数据 + 启动 api 与 admin（D3/D8）
```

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
  - db、tokens、ui、motion、icons、i18n、renderer 按计划陆续加入
- `infra/` 部署：Dockerfile、compose、安装/备份/升级/回滚脚本
- `tools/codegen` 契约 → OpenAPI / JSON Schema（Go / Kotlin 于 M1 接入）

## 提交规范

提交说明格式 `类型(范围): 一句话`，正文写原因与影响；PR 上由 commit-lint 检查。详见 [版本与发布规范](../docs/版本与发布规范.md)。

详见 [M0 实施计划](../docs/M0-实施计划.md)。
