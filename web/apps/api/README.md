# @zhijing/api

业务 API：Fastify 5 + oRPC（按 `@zhijing/contract` 实现），模块化单体。

```bash
pnpm --filter @zhijing/api dev     # tsx 热更新，默认 http://localhost:3000
pnpm --filter @zhijing/api build && pnpm --filter @zhijing/api start
```

| 路径                                      | 说明                                                                           |
| ----------------------------------------- | ------------------------------------------------------------------------------ |
| `GET /healthz`                            | 存活探针（不查依赖）                                                           |
| `GET /readyz`                             | 就绪探针（依赖全部可用才 200，否则 503 并列出失败项；D3 起注册 PG/Redis/存储） |
| `GET /v1/system/health`                   | 契约接口，公开                                                                 |
| `GET /v1/projects?limit=&cursor=&status=` | 契约接口，需要 `project.project.read`                                          |

- **trace_id**：沿用上游 `traceparent` / `x-trace-id` / `x-request-id`，否则新生成 32 位十六进制；写入每行日志（pino 字段 `trace_id`）并通过响应头 `x-trace-id` 回传。
- **错误**：入参校验失败 → `VALIDATION_FAILED`（字段级 issues）；未登记异常 → `INTERNAL_ERROR`（详情只进日志）。
- **身份（临时）**：D7 前非生产环境默认使用演示租户的全权限开发身份；`NODE_ENV=production` 时受保护接口一律 401。
- **数据（临时）**：项目为内存数据（25 条演示项目），D3 换 PostgreSQL 仓储实现，路由不变。

环境变量：`PORT`（3000）、`HOST`（0.0.0.0）、`LOG_LEVEL`、`NODE_ENV`、`APP_VERSION`。

目录：`src/modules/<模块>/`（按业务域划分，模块间只经 service 接口与领域事件通信）、`src/orpc/`（契约实现器、权限闸、OpenAPI 处理器）、`src/plugins/`（健康检查等）。
