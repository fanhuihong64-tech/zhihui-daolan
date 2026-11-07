# ADR-002 Zod + oRPC 单一契约源

- 状态：已采纳（2026-11-07，M0 D2）
- 相关：《M0 实施计划》§4；代码 `web/packages/contract`、`web/packages/sdk`、`web/apps/api/src/orpc`

## 背景

后台、安卓终端、设备网关和将来的第三方集成都要调用同一套接口。手写前后端两份类型、再手写 OpenAPI 文档，
一定会出现"后端改了字段、前端还在用旧名字"的漂移，而且只能在运行时才发现。用户要求前后端无缝衔接。

## 决定

- `web/packages/contract` 是接口与数据形状的**唯一源**：实体、请求与响应、错误目录、领域事件、权限点、设备协议都用 Zod 4 定义。
- 用 oRPC 把契约绑定到服务端实现（`apps/api/src/orpc`），服务端实现必须满足契约类型，否则类型检查失败。
- `pnpm gen` 从契约生成 OpenAPI 3.1、JSON Schema、类型安全 SDK（`packages/sdk`）与安卓侧生成物；生成物提交进仓库。
- CI 的"生成物漂移检查"：`pnpm gen` 之后 `git status --porcelain -- . ../android` 必须为空，不跑 gen 直接提交会失败。
- 错误用契约里的错误目录（稳定的错误码 + 中文说明），前端按错误码处理，不解析报错文本。

## 取舍

- 得到：改一个字段，编译期就能看到所有受影响的调用方；文档与 SDK 永远与实现一致；安卓与外部集成可用 OpenAPI / JSON Schema 生成客户端。
- 放弃：所有接口都绑在 TypeScript + Zod 生态上；契约包变化会触发较多重新构建（由 Turborepo 缓存缓解）。
- 约束：不允许绕过契约直接写 HTTP 路由；新增接口先改契约，再写实现。
