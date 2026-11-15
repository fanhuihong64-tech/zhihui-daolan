# 设备协议测试客户端

模拟一台终端走完 **注册 → 激活 → 换令牌 → 连网关 → 心跳 → 收指令 → 回执**，验收 api 与设备网关的设备闭环（M1，见 `docs/历史/M1-实施计划.md` §3）。
它是协议客户端，不造业务数据：激活用的设备位由后台账号在真实项目下新建。

```bash
cd web
# 1. api（RUN_WORKERS=true 才会消费网关上行流）与网关用同一对令牌密钥
node tools/device-sim/keys.ts > /tmp/device-keys.env   # 生成 DEVICE_TOKEN_PRIVATE_KEY 与 GATEWAY_TOKEN_PUBLIC_KEYS
# 2. 跑两条激活路径
node --env-file=.env tools/device-sim/main.ts --path code    # 路径 B：激活码
node --env-file=.env tools/device-sim/main.ts --path claim   # 路径 A：后台认领设备码
```

后台界面验收用的三个开关：

```bash
node --env-file=.env tools/device-sim/main.ts --code ABCD-2345-EFGH --serve   # 用后台弹窗里的激活码激活并常驻
node --env-file=.env tools/device-sim/main.ts --path wait --serve              # 打印 DEVICE_CODE=…，等后台「认领设备码」
```

`--serve` 常驻心跳并回执全部指令：音量、亮度、开关屏照做并在心跳里回报；凭据轮换、刷新内容真实执行；截屏如实回 `rejected`（测试客户端没有屏幕）。CPU、温度、存储等读不到的量一律报 `null`，不编数值。

协议按文档独立实现（不 import 契约包），同时检验文档与实现一致。退出码 0 表示闭环通过。

## 设备侧加固（凭据轮换、刷新内容、离线补报）

不带 `--serve` 跑完闭环后，接着验收设备侧加固（每步都等后台看到最终状态，任一步不通过退出码非 0）：

1. **批量指令**：`POST /v1/device-commands/batch` 下发调亮度，终端收到并回执。
2. **凭据轮换**：后台下发 `rotateCredentials` → 终端生成新 P-256 密钥对，旧新私钥各签同一原文调 `device-auth/rotate` →
   新私钥换令牌 → 长连接上 `auth.refresh` 续期；连接不断，紧接着的一条指令照常送达。
3. **刷新内容**：后台下发 `refreshContent` → 终端调 `device-auth/content`（`trigger: command`）按期望内容版本对账，
   回执带对账结果（`none / current / update / waiting`）；需要更新时 api 已（重新）下发 `updateContent`，由网关推送。
4. **离线心跳补报**：主动断开 3.5 秒，离线期每秒记一条心跳样本（真实终端按心跳周期记），重连后发 `offlineSummary` 事件，
   后台心跳历史里能看到同样条数的 `backfilled` 记录。

`--serve` 常驻时同样执行 `rotateCredentials` 与 `refreshContent`（不再回 `rejected`）。

## 内容更新（M3 I1）

`--serve` 时收到 `updateContent` 指令会真实走一遍同步：本地已是目标 → 直接成功；上一槽就是目标（回滚）→ 原地切回；
否则按差分基线（当前内容哈希）选差分包、没有就下完整包，带 `Range` 分段下载（失败从断点续传，重试 3 次），
校验整包 SHA-256 → 验签（Ed25519，信任 `ZJ_PACKAGE_PUBLIC_KEYS`，没配时由 `.env` 的 `ZJ_PACKAGE_SIGNING_SEED` 推出）→
差分拼装 → 逐文件哈希与内容哈希 → 切换，过程中回 `progress` 回执，心跳的 `contentVersion` 与真机一致报 `v<序号> <内容哈希前 12 位>`。内容只在内存里。

```bash
node --env-file=.env tools/device-sim/main.ts --path code --serve --name 东门导览屏
```

## 下载 / 刷新内容离线场景

不需要 api 与网关：本地起一个认 `Range` 的文件服务（每次最多回 4 KB，可注入 503），用真实内容包走一遍终端下载链路。

```bash
cd web
node tools/device-sim/download-check.ts                      # 默认用安卓测试夹具 fixture-v1.zip（开发密钥签名）
node tools/device-sim/download-check.ts --package <zip>      # 换成别的只存储 zip 内容包；信任公钥取 ZJ_PACKAGE_PUBLIC_KEYS
```

依次验：两次 503 按 1 s、2 s 退避后从断点续传 → 逐文件校验 → 切换；包内文件签名后被改 → `HASH_MISMATCH`；连续 3 次无进展（退避 1 s、2 s、4 s）→ `DOWNLOAD_FAILED`。两种失败都保留当前版本。退避与终端 `RetryPolicy` 同口径；`--serve` 时 `updateContent` 的下载也用同样的退避。

## 现场求助（feat/assist-call）

模拟终端的求助入口，验收后台告警弹窗、求助记录与设备能力（见 `docs/现场求助与通话.md`）：

```bash
# 带视频能力上线，发一次「问路」求助并常驻：后台回文字、接单、解决时这里打印回复与状态变化
node --env-file=.env tools/device-sim/main.ts --code ABCD-2345-EFGH --serve --capabilities video --assist directions
# 断网排队：先断 3 秒，求助进本地排队，重连后补发（queued = true，保留按下时间）
node --env-file=.env tools/device-sim/main.ts --code … --serve --capabilities voice --assist unwell --assist-offline
```

`--capabilities video|voice|text` 只决定心跳里的摄像头、麦克风、扬声器组合；测试客户端没有真实硬件，板卡如实报未识别（null）。
通话信令（`assist.signal`）默认只打印。测试客户端没有 WebRTC 栈；加 `--signal-stdio` 变成信令桥：
收到的信令按行打印为 `SIGNAL <payload JSON>`，标准输入每行一个 payload JSON 原样发上网关。
e2e（`@assist` 通话用例）里由一个浏览器页充当终端的 WebRTC 一端，信令仍走真实的 api ↔ 网关链路。
