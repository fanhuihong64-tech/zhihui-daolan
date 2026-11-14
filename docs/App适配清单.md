# App 适配清单

## 2026-11-13 · B3-3 位置变化后路网自动重算 + 寻路引擎升级（分支 kimi/t22-backend-b3-3-routing）

### 1. 内容包设备层新增可选字段 `routeOrigin`

- 改了什么：`devices/<设备位>.json` 新增可选字段 `routeOrigin: { x, y, anchorNodeId|null }`。`x` / `y` 是设备位当前坐标（原图像素）；`anchorNodeId` 是它在 `routes.json` 里的入口节点 ID，`null` 表示没有入口（终端应按 `x, y` 垂足临时挂接）。`routes.json` 结构完全不变；`routes` 数组结构不变。
- 旧 App 0.8.0 表现：JSON 解析 `ignoreUnknownKeys = true`，未知字段安全忽略，行为与现在完全一样——单点路线读预计算 `routes`（已从新位置出发，正确）；无障碍 / 多点 / 按时段路线仍从 `routes.json` 的旧入口节点出发，直到用户重新发布。
- 新 App 要改：本地寻路优先用 `routeOrigin`——以 `{x, y}` 为起点；`anchorNodeId` 非空时可直接用该节点，但若它与 `routes.json` 里 `slotId` 指向的节点冲突，以 `routeOrigin` 为准（忽略旧节点）。单点预计算路线不需要改动。

### 2. 设备位置变更下发方式不变

改位仍是「设备层覆盖小差分」→ 期望哈希变化 → 终端对账下差分（R2 机制），不新增指令、不新增消息类型。批量挪 N 台也只是一份覆盖，不会收 N 次。

后台（web/）改动对安卓终端 App 的影响逐条登记在这里：改了什么、旧 App 的表现（必须不崩）、新 App 要改什么才能用上。没有影响的批次不登记，回报里写「本次无 App 影响」。

## 2026-11-13 · B4-1 上传素材提速（分支 kimi/t27-backend-b4-1-upload，安卓本次不改）

### 1. 终端无需改动（协议、内容包、命令都没动）

- 改了什么：只改后台与服务端。后台三处上传入口统一成分片上传（8 MB 一片、可续传、带字节进度），浏览器先把照片压到长边 4096（默认开，可勾「保留原图」），上传完成立即入库、缩略图在后台异步生成。HTTP 契约只**新增**过程（`media.lookup` / `media.uploadStart` / `media.uploadComplete` / `media.deriveRetry`）与可选字段（`Media.derive`），旧的 `media.upload` 保留且行为不变。
- 旧 App 0.8.0 表现：完全一致。内容包仍是 1920 WebP（`mediaTier=standard`），`pois.json` / `routes.json` / 设备层 / 心跳 / 上下行消息一个字段都没变；缩略图没生成完时打包按现有逻辑回退原图，包能出、终端能切。
- 新 App 要改：无。

### 2. 有两点值得知道（不需要改代码）

- **`mediaTier=full` 现在拿到的是「压缩后原图」**：浏览器压缩默认把手机照片缩到长边 4096、JPEG q0.85（勾了「保留原图」则原样）。4K 屏仍够用（4096 ≥ 3840），体积比原图小一半以上，终端下载更快。若将来有 8K 屏需求，再评估是否放宽到 8192。
- **同一张图「秒传」**：后端按压缩后文件的 SHA-256 去重，同一张图重复上传不会重复占空间；终端侧无感知（媒体 ID 可能复用已有那条）。
- 生成物：本次未改契约里终端消费的部分（`DeviceMessageType`、`ContentPackage`），`pnpm gen` 的 Kotlin 产物无差异；Go 网关生成物无差异。

## 2026-11-13 · B3-5 下发即通知（后台分支 kimi/t23-backend-b3-5-notice；安卓已适配，分支 kimi/t4-rollout-notice）

### 1. 新下行消息 `rollout.notice`（网关 → 终端，可选能力）

- 改了什么：契约 `DeviceMessageType` 新增一个取值 `rollout.notice`；下发一开始（含定时到点、含分批下发里还没轮到的后批），api 给全部在线目标各发一条：
  `{ rolloutId, releaseSeq, versionLabel, kind, estimatedBytes, batch, expectedStartAt|null, title, quiet }`。
  `kind`：`content` / `customize` / `standby` / `settings` / `device_layer`；`versionLabel` 是给人看的内容版本号（第 1 个内容版本 = `ZJ1.1`，第 2 个 = `ZJ1.2`）；`batch` 从 0 起（第 1 批 = 0）；`quiet` 为 true 表示小更新（设备层覆盖），不打扰游客。网关对下行信封原样转发，未做任何改动。
- 旧 App 0.8.0 表现：信封里的 `type` 解不出来，按既有的「忽略无法解析的消息」分支处理——**不崩、不回执、不断线，后续的 `command(updateContent)` 照常处理**。因此旧 App 的下发流程与现在完全一致（后台静默更新、首激活/无内容时才出现进度页）。服务端不依赖旧 App 回执，也不会因缺少回执判失败。
- 新 App 要改：
  - 收到 `rollout.notice` 后，在导览、点位详情、屏保等页面顶部显示提示条「有新内容正在更新 · ZJ1.1」（`title` / `versionLabel` 用服务端给的）；下载中显示进度百分比；`switchWhen = idle` 且已校验时改为「新内容已就绪，空闲时自动切换」；切换完成显示「已更新到 ZJ1.1」3 秒后消失；失败不打扰游客，只在维护页显示。求助通话、讲解播放中不遮挡，只在角落显示小圆点；屏保页显示在底部，不影响素材播放。
  - 收到并显示后回一条 `event`：`kind = rollout_notice_shown`，`data = { rolloutId }`（新契约 `DeviceRolloutNoticeShown`）。后台据此把该设备从「已送达」升级为「已通知（终端已显示）」。
  - `quiet = true` 时只在维护页显示，不弹提示条。

### 2. `command(updateContent)` 参数新增可选字段 `notice`

- 改了什么：`UpdateContentParams` 新增可选 `notice: { kind, versionLabel, estimatedBytes, title, quiet }`，含义同上，`estimatedBytes` 是**这台设备**实际要下载的字节（差分基线对得上用差分大小，否则整包）；改位触发的设备层覆盖小差分 `kind = device_layer`、`quiet = true`。
- 旧 App 0.8.0 表现：JSON 解析 `ignoreUnknownKeys`，未知字段忽略；不读 `notice` 即行为与现在完全一样。缺失 `notice` 时，新 App 也应按 `kind = content`、`quiet = false` 处理。
- 新 App 要改：收到指令即显示提示（不必等 `ContentProgressScreen` 的进度页），这样「能立即知道」才真正变成「能立即看到」。设置类指令（音量、亮度、开关机等）不带 `notice`，不应弹「有新内容」。

### 3. 终端事件 `event` 新增 kind `rollout_notice_shown`

- 改了什么：`DeviceEventKind` 新增一个取值，`data` 结构为 `{ rolloutId }`。网关原样上行，api 按 kind 处理并写进下发目标时间。
- 旧 App 表现：不发这个事件，无影响。
- 新 App 要改：按第 1 条要求回执。未回执时后台只显示「已通知（已送达）」，不影响下发结果。

### 4. 后台接口新增字段（终端不消费）

- `RolloutTarget` 新增可选 `deliveredAt` / `notifiedAt` / `noticeShownAt`；`RolloutCounts` 新增可选 `notified` / `downloading` / `waiting`。都是后台展示用，安卓不调用。
- 内容包格式、`routes.json`、设备层 `devices/<slot>.json`、心跳字段均未改动。

### 5. 生成物说明

- Go 协议生成物（网关）已随契约重新生成并提交。
- Kotlin 协议生成物（`android/core/.../generated/protocol/Protocol.kt` 与 `pkg/ContentPackage.kt`）与本次契约不同步是**故意的**：本任务不改 `android/`，安卓侧在实现第 1–3 条时按 `pnpm gen` 重新生成即可拿到 `DeviceMessageType.ROLLOUT_NOTICE`、`RolloutNoticePayload`、`DeviceEventKind.ROLLOUT_NOTICE_SHOWN`、`UpdateContentNotice`。

## 2026-11-13 · B3-2 移动设备与批量移动（分支 kimi/t28-backend-b3-2-move）

### 1. 拖动、批量移动与楼层：协议与内容包不变，终端只收到「设备层变了」

- 改了什么：纯后台界面与既有接口。空间编辑器新增「移动设备」模式（单台拖动、Shift 框选多台整体平移/旋转/对齐）、设备位命中区 44×44、4 屏幕像素拖动阈值、平板长按 300ms 拖动；批量保存走已有的 `deviceSlot.place`（≤200 条一批、同一事务），坐标仍是**原图像素整数**，接口字段、错误码、内容包格式都没改。编辑器改位写回的 `floor` 改为当前空间楼层（原先写死 0）；多层空间里拖设备位不再把楼层改回 0。
- 旧 App 表现：无影响。挪位后设备层覆盖照旧走 `#notifyDeviceLayersChanged` 的统一入口：**批量挪 N 台也只在事务提交后按项目刷一次覆盖、发一次设备层小差分**，不会让终端收 N 次；终端按既有 R2 机制对账后拿差分。位置语义、`hereX/hereY`、朝向字段都不变。
- 新 App 要改：无。批量移动不新增指令种类、不加协议字段。

### 2. 「已保存并下发终端」提示的文案

- 改了什么：单台与批量移动成功后 toast 说明「终端下次同步时按新位置显示『您在这里』；导览路线按新位置在下次发布后更新」。
- 旧 App 表现：无影响，只是后台文案。B3-3 的「挪位后路网自动重挂接、单点路线立即从新位置出发」落地后，这句文案会再收紧（届时另记一条），本轮不承诺终端立即拿到新路线。
- 新 App 要改：无。

## 2026-11-13 · B3-1 设备选位地图（分支 muse/backend）

### 1. 「您在这里」落点精度提高，协议与内容包不变

- 改了什么：纯后台界面。认领设备码、新建设备位、调整位置、空间页设备位面板四处从静态缩略图点选换成可缩放/平移的 MapLibre 选位地图，能放大到原图 1:1 精确落点，底图叠路网与点位作参照，靠近路网可吸附到路段垂足。坐标仍是**原图像素整数**，走既有的 `deviceSlot.update / create / claim / place`，接口、字段、内容包格式与下发流程都没动；屏幕上看到的地图坐标不会写进库。
- 旧 App 表现：无影响。终端「您在这里」和单点路线本来就按内容包里的 `hereX / hereY`（原图像素）画，后台落点更准后终端只是位置更准，不崩、行为不变。
- 新 App 要改：无。若后续在 App 内做「现场标定并回传坐标」，务必同样回传原图像素而非屏幕坐标。
- Kotlin 协议生成物（`android/core/.../generated/protocol/Protocol.kt` 与 `pkg/ContentPackage.kt`）已由 T4 跑 `pnpm gen` 重新生成并提交：`DeviceMessageType.ROLLOUT_NOTICE`、`RolloutNoticePayload`、`DeviceEventKind.ROLLOUT_NOTICE_SHOWN`、`DeviceRolloutNoticeShown`、`UpdateContentNotice`（及其 kind 枚举）。
- 生成器在 Kotlin 侧把 `UpdateContentNoticeKind` 生成成了两份（`protocol` 包给 `rollout.notice.kind`，`pkg` 包给 `updateContent.notice.kind`）。两边取值相同但类型不同、不能互相比较；终端按各自类型分别引用，行为正确。根治需要改 `web/packages/codegen`，不在安卓任务范围。

### 6. 安卓侧适配结果（T4，分支 kimi/t4-rollout-notice）

1. 提示条：`android/core` 新增 `RolloutNoticeCenter` 状态机（下载中带百分比 / 空闲就绪 / 已更新到 ZJ1.N / quiet 只进维护页 / 失败不打扰游客 / 设置类指令不弹 / notice 缺失按 content 非 quiet）；`android/app` 顶部细条（屏保页贴底、求助通话与讲解播放时缩成角上小圆点、不接收触摸），文案进多语种导览文案表（`GuideStrings`）与 `strings.xml`（维护页）。
2. 回执：终端显示提示后回 `event(kind=rollout_notice_shown, data={rolloutId})`，同一 `rolloutId` 只回一次；离线走既有事件队列，重连补发。
3. 未知类型：`rollout.notice` 解不出来时按既有「忽略无法解析的消息」分支处理，不断线、不影响后续 `updateContent`。

## 2026-11-12 · B2 后台第二轮（分支 muse/backend）

### 1. 删设备后终端再刷令牌返回 `DEVICE_CREDENTIAL_REVOKED`

- 改了什么：纯后台行为。删设备时，设备的全部凭据在同一事务里写进凭据墓碑表（保留 90 天）。终端下一次刷令牌时：凭据行已不存在，令牌接口（`/v1/device-auth/token`、`/rotate`）改查墓碑——能用墓碑里留存的公钥验过签名、且设备号对得上，才回 `DEVICE_CREDENTIAL_REVOKED`（验不过或查无此凭据仍回通用认证失败，不给试探口子）。终端当时在线的，网关另以关闭码 4403 主动断开。接口、命令格式不变。**注意时限：墓碑只保留 90 天——离线超过 90 天才回来的终端，墓碑已被清理，会退回通用的 `DEVICE_AUTH_FAILED`（退避重试、回不到激活页），这类超长离线设备需要在后台重新激活。**
- 旧 App 表现：现行 App 的令牌失败策略（TokenFailurePolicy）本就把 `DEVICE_CREDENTIAL_REVOKED` 归入「清凭据、回激活页」，删设备后的终端正是走这条——不崩、不空转重试。
- 新 App 要改：**无**。（本条目此前写过「新 App 要改」，返工核对现行 App 策略后作废：既有策略已覆盖。）

### 2. 版本号 ZJ 系列（显示规则）

- 改了什么：仅后台显示层与规范。心跳、接口里的版本字段格式**不变**（仍为内部语义化号，如 `1.0.0`，含构建号写法不变）。
- 旧 App 表现：无影响，后台把老终端上报的 `0.8.0` 原样显示为 `App 0.8.0`。
- 新 App 要改：终端屏幕上的版本展示按 ZJ 规则渲染——内部号 ≥1.0.0 显示 `ZJ主.次`（修补非 0 时三段，如 `ZJ1.0.1`），0.x 原样。下一版打包 versionCode 按新公式 `主×1000000＋次×10000＋修补×100＋构建序号`，且必须 > 800662（现行值）；细则见 `docs/版本与发布规范.md` §6.1。

### 3. API 响应压缩协商（br/gzip）

- 改了什么：API 对 >1KB 的 JSON 响应按请求的 `Accept-Encoding` 协商压缩（br/gzip/deflate）；没声明的编码绝不会被用。新增 `Server-Timing` 响应头（db/app/total 毫秒），纯附加信息。后台静态资源改构建期预压缩，与终端无关。
- 旧 App 表现：OkHttp 默认只声明 gzip 并自动解压，无感；`Server-Timing` 忽略即可。
- 新 App 要改：无。若将来在 App 侧自定义拦截器声明 `Accept-Encoding: br`，必须同时具备 brotli 解码库，否则会拿到压缩字节解不开。

### 4. 契约纯附加两处（不影响终端）

- `deviceSlot.delete` 入参新增可选 `retireBoundDevice`（后台「退役并删除」用）；契约包新增子路径出口 `./errors`、`./auth`。无字段删除或改义，内容包、心跳、命令、激活流程均未动。
- 补充（返工 R1）：「退役并删除」在服务端补齐了双闸——调用者须同时具备退役权限并完成二次验证，缺一返回 `PERMISSION_DENIED` / `STEP_UP_REQUIRED`（契约错误码纯附加）。终端侧无感知。
- 补充（返工 R3 后）：设备被「退役并删除」后，其终端下一次刷令牌返回 `DEVICE_RETIRED`——现行 App 的令牌失败策略同样把它归入「清凭据、回激活页」，无需 App 改动。
- 补充（返工三 Q5）：`deviceSlot.delete` 新增错误码 `DEVICE_SLOT_BINDING_CHANGED`（409，管理台用，终端不消费）：删除设备位时若绑定关系在确认后又变了（例如并发激活了新设备），服务端拒绝删除并返回此码。

## 2026-11-11 · B1 后台收尾打磨（分支 muse/backend）

### 1. 发布前检查新增警告码 `terminal_first_space_only`

- 改了什么：契约 `ReleaseCheckCode` 枚举新增一个取值；项目空间数 > 1 时，`release.check` 的报告多一条 warning 级问题，发布弹窗里展示。开放接口文档（openapi）已重新生成。注意：这是既有枚举**新增一个值**，不是新增字段——消费方按字符串读 `code` 即可，未知码的展示文案走同对象的 `message` 字段兜底。
- 旧 App 表现：无影响。发布检查是后台管理接口，安卓 App 根本不消费这个接口；内容包格式、字段、路由都没动。
- 新 App 要改：无。如未来要在 App 里展示发布检查结果，按未知警告码做通用展示即可（码是普通字符串字段 `code`，文案在 `message` 里）。

### 2. 换机继承：新机只接旧机「当前生效」的那一版

- 改了什么：纯服务端行为（返工 R4/R5 后口径）。设备在原设备位重新激活（换机）时，继承规则按旧机当前实际在播的版本走，不再把旧机的历史下发一股脑搬过去：
  - 单台下发：旧机当前生效的那一单改挂新设备（补一条待生效目标、撤掉旧机未完成的同单目标与排队指令）；旧机更早的、已被取代的下发单**不**继承。
  - 全员下发：没有可搬的东西——新机激活后自动按全员单的最新版对账（`desiredFor` 本就覆盖全部设备）。
  - 设备组下发：跟着「设备组名单过户」走——换机事务里各组的设备名单把旧机 id 换成新机 id，新机随组员身份接到组下发当前生效的那一版。
  - 单台定制层（旧写法 `scope_kind='device'`）照旧在绑定事务里改挂新设备。
- 旧 App 表现：与此前一致或更好——新机首次对账（`desiredFor`）收到的是旧机正在播的那一版，不多不少。协议与内容包无变化，不崩。
- 新 App 要改：无。

### 3. 设计令牌新增两个层级常量

- 改了什么：tokens 源新增 `overlayStacked`（1250）与 `modalStacked`（1260），生成产物含 Kotlin（`ZjTokens` 新增 `overlayStacked` / `modalStacked` 两个 `const val`，纯新增）。
- 旧 App 表现：无影响，不引用即不存在。
- 新 App 要改：无。若安卓侧出现「弹窗上再开弹窗」的叠层场景，可直接采用这两个层级值，与后台保持一致。

### 其余 B1 项（无 App 影响，仅备注）

- 界面四修、同事务并发查询改顺序、部署脚本签名种子报错退出、z-index 令牌化（后台侧）、knip 清理与 device-sim 工具链：均为后台 / 服务端 / 工具链内部变化，不改变任何终端接口、命令、内容包或心跳字段。
- **运维红线（种子）**：已装终端只信任平台**最初的**内容包发布种子。已有平台的 `.env` 缺种子时脚本报错退出是保护动作——把原种子填回即可；**任何时候不要对已有平台跑 `--new-seed`**，换种子等于让全场已装终端从此验签失败、收不到新内容包。

### B1+B2 返工五（P3：Redis 断线韧性）

- 改了什么：服务端内部——duplicate() 复制出的 Redis 客户端（实时 Hub 订阅连接、上行消费独占连接）补挂 error 监听，Redis 断线/重建时 api 进程不再因未捕获的 'error' 事件退出，靠客户端自动重连恢复。
- 旧 App 表现：无影响。**P3 不影响 App 协议，无需适配**：无接口、字段、命令、内容包、心跳变化；终端侧最多感知为平台短暂重连（与既有断线重连行为一致）。

### B1+B2 返工六（placeSlots 多槽位加锁顺序）

- 改了什么：纯服务端内部——空间编辑器批量拖动定位（`placeSlots`）的事务开头，先按「设备位 id 升序」把本批设备位一次锁齐，再按原逻辑逐条更新；与设备激活/挪位（`#bind`）共用同一加锁顺序，消除两边交叉时的 PostgreSQL 死锁（40P01，表现为一次改位或激活报 500 并整批回滚）。接口入参、返回、错误码与改位语义均未变。
- 旧 App 表现：无影响。**不影响 App 协议，无需适配**：终端不调用这个后台接口；改位成功后的内容下发流程、命令与内容包格式都没动。
- 新 App 要改：无。

### B3-4 · 知径智慧导览大脑一期（统一任务调度 + 健康巡检）

- 改了什么：纯后台与服务端内部——新增后台任务登记、运行追踪（Prometheus 指标 + Redis 最近 20 次）、
  每 5 分钟健康巡检、站内告警、死信重新入队，以及平台系统页「运行状态」区块与项目概览的运行提醒。
  新增后台接口 `GET /v1/brain/overview`、`POST /v1/brain/patrol`、`POST /v1/brain/dead-letters/redrive`、
  `GET /v1/brain/tenant-health`；审计动作枚举新增 `brain.dead_letter.redrive`。开放接口文档已重新生成。
- 旧 App 表现：无影响。终端不消费这些后台接口，也没有新的指令类型、消息类型、内容包字段或心跳字段；
  巡检与任务追踪都只读数据库 / 队列 / 存储。0.8.0 终端行为与之前完全一致。
- 新 App 要改：无。若未来要在终端展示平台健康状态，请另行约定只读接口；本次不涉及。
