# 设备协议测试客户端

模拟一台终端走完 **注册 → 激活 → 换令牌 → 连网关 → 心跳 → 收指令 → 回执**，验收 api 与设备网关的设备闭环（M1，见 `docs/M1-实施计划.md` §3）。
它是协议客户端，不造业务数据：激活用的设备位由后台账号在真实项目下新建。

```bash
cd web
# 1. api（RUN_WORKERS=true 才会消费网关上行流）与网关用同一对令牌密钥
node tools/device-sim/keys.ts > /tmp/device-keys.env   # 生成 DEVICE_TOKEN_PRIVATE_KEY 与 GATEWAY_TOKEN_PUBLIC_KEYS
# 2. 跑两条激活路径
node --env-file=.env tools/device-sim/main.ts --path code    # 路径 B：激活码
node --env-file=.env tools/device-sim/main.ts --path claim   # 路径 A：后台认领设备码
```

协议按文档独立实现（不 import 契约包），同时检验文档与实现一致。退出码 0 表示闭环通过。
