# 知径 · 后台端（web）

后台网站、业务 API、设备网关与共享包，pnpm monorepo。

```bash
pnpm install
pnpm dev:infra   # 本地依赖：PostgreSQL、Redis、MinIO、Mailpit
pnpm dev         # 迁移 + 种子数据 + 启动 api 与 admin
```

- `apps/` 可运行的应用：admin（后台网站）、api、gateway（M1）、mobile（M5）、vision（M2）
- `packages/` 共享包：contract（单一契约源）、sdk、db、tokens、ui、motion、icons、i18n、core、renderer、config
- `infra/` 部署：Dockerfile、compose、安装/备份/升级/回滚脚本
- `tools/` 代码生成等工具

详见 [M0 实施计划](../docs/M0-实施计划.md)。
