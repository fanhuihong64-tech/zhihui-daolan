# 设备网关（Go）· M0 骨架，M1 启用

终端设备的长连接与下发入口。M0 只建骨架与边界，不接受任何设备连接。

| 路径                     | 说明                                                                                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `GET /healthz`           | 存活：进程能响应即 200                                                                                                     |
| `GET /readyz`            | 就绪：业务 API（`GATEWAY_API_URL`）的 `/healthz` 可达才 200                                                                |
| `GET /metrics`           | Prometheus：`zhijing_gateway_connections`、`zhijing_gateway_connect_rejected_total`、`zhijing_gateway_http_requests_total` |
| `GET /v1/device/connect` | 设备长连接入口（M1 升级为 WebSocket / MQTT 5）。现在：无凭据 401，有凭据 501                                               |

## 与 api 的契约边界

- **协议类型唯一来源是 `@zhijing/contract` 的 `device.*`**：M1 由 `tools/codegen` 生成 JSON Schema → Go 结构体到 `internal/protocol/`（与安卓端 Kotlin 同源），网关不手写协议结构。
- **鉴权**：设备令牌由 api 在激活时签发；网关只校验（`internal/auth.Authenticator`），不读业务表。M0 是 `DenyAll`。
- **下行**：api 的 Outbox → Redis 实时频道已存在（SSE 在用）；网关 M1 订阅同一事件流，按设备过滤后下发。
- **上行**：心跳、截屏、状态回传经 api 的内部接口写库（M1 定义在契约 `device.*`），网关不直连数据库。
- 错误响应结构与 api 一致：`{ code, status, message }`；日志沿用 `traceparent` / `x-trace-id` 作 `trace_id`。

## 本地

```bash
cd web/apps/gateway
go test ./... && go run ./cmd/gateway      # GATEWAY_ADDR=:8080 GATEWAY_API_URL=http://localhost:3000
```

镜像：`web/infra/docker/gateway/Dockerfile`；部署：`infra/deploy/compose.yml` 的 `gateway`（`--profile gateway`）。
