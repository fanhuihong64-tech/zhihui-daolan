# @zhijing/api

业务 API：Fastify 5 + oRPC（按 `@zhijing/contract` 实现），模块化单体。

```bash
pnpm --filter @zhijing/api dev     # tsx 热更新，默认 http://localhost:3000（先 pnpm dev:infra && pnpm db:setup）
pnpm --filter @zhijing/api build && pnpm --filter @zhijing/api start
```

| 路径                                                      | 说明                                                                                        |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `GET /healthz`                                            | 存活探针（不查依赖）                                                                        |
| `GET /readyz`                                             | 就绪探针（postgres、redis 都可用才 200，否则 503 并列出失败项；对象存储检查随存储抽象加入） |
| `GET /v1/system/health`                                   | 契约接口，公开                                                                              |
| `GET /v1/projects?limit=&cursor=&status=`                 | 契约接口，需要 `project.project.read`                                                       |
| `GET /v1/projects/{id}`                                   | 项目详情 + 空间 / 点位 / 道路 / 设备数量，`project.project.read`                            |
| `GET /v1/spaces?projectId=`、`/v1/spaces/{id}`            | 空间（底图、两角配准、入口、点位与道路数），`space.space.read`                              |
| `GET /v1/pois?projectId=&spaceId=&typeId=&limit=&cursor=` | 点位，游标分页（limit ≤ 100），`space.poi.read`                                             |
| `GET /v1/poi-types?projectId=`                            | 点位类型与各类型点位数（图例），`space.poi.read`                                            |
| `GET /v1/routes?spaceId=&limit=&cursor=`                  | 道路 / 游线像素折线，`space.route.read`                                                     |
| `GET /v1/devices?projectId=&status=`、`/v1/devices/{id}`  | 设备，状态按最后在线时间实时计算（5 分钟窗口），`device.unit.read`                          |
| `GET /v1/assets/{id}`                                     | 资源文件本体（底图、图标），长期缓存 + ETag（内容 SHA-256），`content.asset.read`           |

- **trace_id**：沿用上游 `traceparent` / `x-trace-id` / `x-request-id`，否则新生成 32 位十六进制；写入每行日志（pino 字段 `trace_id`）并通过响应头 `x-trace-id` 回传。
- **错误**：入参校验失败 → `VALIDATION_FAILED`（字段级 issues）；未登记异常 → `INTERNAL_ERROR`（详情只进日志）。
- **身份**：开发与生产一样必须登录，没有默认身份。会话来自 HttpOnly Cookie `zj_session`（`src/auth/service.ts`），
  统一中间件（`src/orpc/implementer.ts`）按契约 meta 依次校验：未登录 401 → 角色预览只读 → 套餐功能包 → 权限点 → step-up；
  数据范围由仓储按会话里的成员资格过滤。口令哈希、TOTP、对称加密用 Better Auth（`better-auth/crypto`、`@better-auth/utils/otp`）。
  找回密码与邀请链接走发送通道（`src/auth/channel.ts`）：开发环境写日志，生产接入短信 / 邮件前不发送。
- **数据**：各模块的 `Pg*Repository`（每个操作在 `withTenant` 事务里执行，RLS 生效）；内存实现只用于单测。写操作与领域事件同事务写入 outbox。
  模块之间只调对方的仓储接口：project.get 的统计来自 space、device 模块的 `countsForProject`；空间与点位里的资源引用来自 content 模块的 `AssetRepository.describe`。
- **对象存储**：`STORAGE_DRIVER=fs`（默认，目录 `STORAGE_DIR`，默认 `web/.data/objects`）或 `s3`（`S3_*`），见 `@zhijing/storage`。
- **真实数据**：用 `pnpm dataset:import <数据集目录>` 导入（见 `tools/dataset-import`），开发库不再写入占位项目。
- **幂等**：契约 `meta.idempotent` 的写接口自动接入 `Idempotency-Key`（`idempotency_keys` 表，24h），重放首次结果；同键不同内容 `IDEMPOTENCY_KEY_REUSED`，处理中 `IDEMPOTENCY_IN_PROGRESS`。
- **后台工作**（`RUN_WORKERS` 默认开）：Outbox 投递器 → pg-boss `domain-events` 队列（模块用 `infra.events.on(type, handler)` 订阅，至少一次，按事件 ID 去重）+ Redis 频道 `zhijing:events:<租户>`（实时推送）；`maintenance` 队列每 15 分钟清理。

环境变量：`PORT`（3000）、`HOST`（0.0.0.0）、`LOG_LEVEL`、`NODE_ENV`、`APP_VERSION`、`DATABASE_URL`、`DATABASE_RELAY_URL`、`REDIS_URL`、`RUN_WORKERS`、`STORAGE_DRIVER`、`STORAGE_DIR`、`S3_*`（见 `web/.env.example`；生产必须显式配置连接串）。

目录：`src/modules/<模块>/`（按业务域划分，模块间只经 service 接口与领域事件通信）、`src/orpc/`（契约实现器、权限闸、幂等中间件、OpenAPI 处理器）、`src/idempotency/`、`src/infra/`（连接池、Redis、pg-boss、投递器装配）、`src/jobs/`（领域事件订阅）、`src/plugins/`（健康检查等）。
