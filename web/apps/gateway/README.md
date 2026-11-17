# 设备网关（Go）· M1

终端设备的长连接入口：WebSocket、令牌校验、心跳、在线路由、指令下发与回执、优雅关闭、指标。协议与连接生命周期见 [android/README.md](../../../android/README.md) 的「激活与长连接」「远程指令与降级」两节。
网关**不连数据库**：只持有设备令牌公钥与 Redis，被攻破也拿不到业务数据。

| 路径                     | 说明                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------- |
| `GET /healthz`           | 存活                                                                                  |
| `GET /readyz`            | 就绪：api `/healthz` 可达、Redis 可用、不在排空中                                     |
| `GET /metrics`           | Prometheus：连接数、拒绝数、收到的消息、下发的指令、上行写入 / 失败、背压断开、踢下线 |
| `GET /v1/device/connect` | 设备长连接。`Authorization: Bearer <访问令牌>`，或子协议 `zhijing.v1, bearer.<令牌>`  |

## 与 api 的边界（Redis）

| 方向 | 键 / 频道                           | 内容                                                                                                        |
| ---- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 路由 | `zj:dev:route:<设备>` = 节点 ID     | 上线时写（TTL 90 秒，心跳续期），断开时只删指向本节点的                                                     |
| 下行 | 频道 `zj:gw:<节点>`                 | `{op:"command", deviceId, envelope}` 原样转给终端；`{op:"kick", deviceId, closeCode}` 断开                  |
| 上行 | 流 `zj:dev:up`（`MAXLEN ~ 100 万`） | `id, kind(online/offline/heartbeat/ack/event), deviceId, tenantId, node, at, data`；api 以消费组 `api` 读取 |
| 吊销 | `zj:dev:revoked:<凭据>`             | api 吊销、凭据轮换时写；网关验签后查（连接时本地缓存 10 秒，在线续期不走缓存）                              |

协议类型只用生成物 `internal/protocol/protocol_gen.go`（`pnpm gen` 从 `@zhijing/contract` 的 `device.*` 生成，勿手改）。

## 连接生命周期

1. 令牌桶限接入速率（默认每秒 500，超出 503 + `Retry-After`）→ 验签（Ed25519，按 `kid` 选公钥）→ 查吊销表。
2. 升级 WebSocket，登记连接：同一设备在本节点的旧连接 4409 关闭；在别的节点则发 `kick` 过去；写路由；上报 `online`。
3. 发 `hello`（会话 ID、服务器时间、心跳间隔、令牌到期）。
4. 收 `heartbeat`（续路由、写上行）、`command.ack`（写上行，失败重试 3 次）、`auth.refresh`（换新令牌延长会话；吊销表不走缓存；凭据轮换后的新令牌照收，会话改记新凭据、不断线）、`event`（`offlineSummary` 离线补报与回执一样重试 3 次）。未知类型或坏信封：先发 `error` 再 4400。
5. 3 个心跳周期没有任何帧 → 4408；令牌到期未续 → 4401；发送队列（64）满 → 4429。
6. 断开：删路由（只删指向本节点的）、上报 `offline`（被顶替的旧连接不报）。
7. SIGTERM：`/readyz` 转 503、拒绝新连接、每批 1000 条发 1012（间隔 1 秒），等会话报完离线后退出。

## 配置

| 变量                        | 默认                     | 说明                                                                                            |
| --------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------- |
| `GATEWAY_ADDR`              | `:8080`                  | 监听地址                                                                                        |
| `GATEWAY_API_URL`           | `http://localhost:3000`  | 就绪检查用                                                                                      |
| `GATEWAY_REDIS_URL`         | `redis://localhost:6379` | 与 api 同一个 Redis                                                                             |
| `GATEWAY_TOKEN_PUBLIC_KEYS` | （空 = 拒绝所有设备）    | `kid:base64url公钥,…`，与 api 的 `DEVICE_TOKEN_PRIVATE_KEY` 成对；轮换时先加新公钥再切 api 私钥 |
| `GATEWAY_NODE_ID`           | 主机名 + 随机后缀        | 多节点必须各不相同                                                                              |
| `GATEWAY_HEARTBEAT_SECONDS` | 30                       | 下发给终端的心跳间隔                                                                            |
| `GATEWAY_CONNECT_RATE`      | 500                      | 每秒接入上限                                                                                    |

## 本地

```bash
cd web
node tools/device-sim/keys.ts > /tmp/device-keys.env            # 一对令牌密钥
set -a; . ./.env; . /tmp/device-keys.env; set +a
RUN_WORKERS=true DEVICE_GATEWAY_URL=ws://127.0.0.1:8080/v1/device/connect pnpm --filter @zhijing/api dev
(cd apps/gateway && go run ./cmd/gateway)
node --env-file=.env tools/device-sim/main.ts --path code         # 协议测试客户端：注册→激活→上线→收指令→回执

cd apps/gateway && TEST_REDIS_URL=redis://localhost:6379 go test -race ./...   # 集成测试用 Redis DB 15
```

镜像：`web/infra/docker/gateway/Dockerfile`；部署：`infra/deploy/compose.yml` 的 `gateway`（`--profile gateway`），`install.sh` 自动生成令牌密钥对。
