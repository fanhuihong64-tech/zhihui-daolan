# 应用（web/apps）

可运行的应用，每个目录一个独立进程或站点。共享逻辑放 `../packages/`。

| 目录 | 是什么 |
|---|---|
| `admin/` | 后台网站（React + Vite） |
| `api/` | 业务 API（Fastify + oRPC） |
| `gateway/` | 设备网关（Go，WebSocket 长连接） |
| `h5/` | 游客扫码带走的手机页 |
