# 知径 · 安卓端（android）

景区导览大屏终端（Kotlin + Jetpack Compose 原生壳）。竖屏与横屏同等完整，兼容 Android 9–16（API 28–36）。
设计依据：[终端体验设计](../docs/终端体验设计.md)、[内容包格式](../docs/内容包格式.md)、[路网与寻路](../docs/路网与寻路.md)。

## 结构

| 模块 | 内容 | 依赖 |
|---|---|---|
| `app/` | 终端 App：导览主界面（`guide/`：MapLibre / Compose 两种底图引擎、标记叠加层、首页、搜索、详情、屏保、闲置、U 盘内容导入）；Compose 入口与终端主题、首次启动流程（启动页 → 联网引导 / 设备码 / 激活码 → 激活成功）、`TerminalController`（按凭据切换激活与长连接）、远程指令执行与健康上报（`device/`）、配网（`provisioning/`：Wi‑Fi 大键盘、扫码配网、U 盘）、Kiosk（`kiosk/`：Device Owner + LockTask、看门狗、开机自启、崩溃重启、四角维护入口） | `:core`、`:hal` |
| `core/` | 设计 token、自适应规则；设备协议（`generated/protocol` 生成物 + `protocol/` 编解码与时钟校准）、激活流程（`activation/`）、Keystore 设备密钥（`device/DeviceKeys.kt`）、加密凭据（`credentials/`）、令牌与网关长连接（`gateway/`）、服务器地址与配网文件（`server/`）、开关机计划（`power/`）、HTTP 客户端；内容包（`generated/pkg` 生成物 + `content/`：Ed25519 验签、`PackageStore` 双槽、PMTiles 读取、投影、`GuideContent`、`MarkerPlanner`） | 无 |
| `hal/` | 硬件抽象：屏幕信息（像素、dpi、报告的物理尺寸）、网络状态、亮度音量、按周规则的硬件定时开关机；各接口都有默认实现，主板 SDK 适配以插件替换 | 无 |

依赖方向 `app → core`、`app → hal`，`core` 与 `hal` 互不依赖。

### 自适应规则（`TerminalScale` / `TerminalViewport`，有单测）

- 设计单位按短边 1080 归一：`density = 短边像素 / 1080`，在 `TerminalTheme` 里覆盖 `LocalDensity`，于是 1 设计单位 = 1 dp；720p ×0.667、1080p ×1、4K ×2。布局密度不用系统报告的 xdpi / ydpi。
- 尺寸基准 `uiScale`（`TerminalViewport`）：以 1920×1080 / 1080×1920、160 dpi 为基准屏，屏幕短边 dp = `短边像素 × 160 / densityDpi`，`uiScale = 短边 dp / 1080`，钳制 **0.75–1.6**。基准屏（1920×1080@160、3840×2160@320）都是 1，旧设备升级后外观不变。**缩小只由上面的短边密度归一负责**：短边密度已经让小屏等比缩小，`uiScale` 再小于 1 会缩两次，所以 `effectiveUiScale` 把小于 1 的值按 1 处理（1080p@320、720p@240 与旧版一致），只保留大于 1 的大屏放大。`densityDpi` 只用来估算短边 dp，异常值由钳制止损。
- 字号：所有文字按「基准 sp × uiScale」缩放（`Txt` 统一处理，行高同比例），夹在 **14–160 sp 等效**；系统字体缩放尊重但钳在 **0.9–1.3**。公共壳（`Txt`、`ZjButton` / `ZjCard`、`TerminalHeader`、状态小签、列表行、码位、页面安全边距 `TerminalMetrics.edge`）一起缩放，页面不再各自换算。
- 字号系数按屏幕对角线英寸取表（32:1.15、43:1.0、55:1.0、65:0.92、75:0.88、86:0.85），档间线性插值，小于 32 寸沿 32→43 外推，钳制 0.85–1.25；通过 `Density.fontScale` 作用于 sp 文字，图标用 `TerminalMetrics.icon()` 同步缩放，不改栅格。尺寸来自后台设备位，未知时取 1.0。
- 布局断点（`TerminalBreakpoints`，按宽/高）：<0.50 紧凑竖屏、0.50–0.80 普通竖屏、0.80–1.25 方屏（用横屏布局）、1.25–1.60 紧凑横屏、1.60–2.10 普通横屏、>2.10 宽横屏。

### 终端 token

`TerminalTokens` 能取自 `ZjTokens` 的都取自那里（黛蓝 `brandNight`、朱砂 `accentFill / accentPrimary`、`status.*` 等）；
终端体验设计 §10.6 里 tokens 包还没有的黛蓝色阶（dai.800 / 100 / 300 / 400）和终端字号、触控、圆角、安全边距暂定义在本文件，
等 `web/packages/tokens/tokens.source.json` 加上 `terminal` 组后改为生成物。朱砂只给设备码（本屏唯一关键数字）与品牌标。

### 字体

`app/src/main/res/font/` 的 TTF 由 `web/packages/fonts/files/` 的 WOFF2 转出（fontTools；Geist Mono 可变字体取 400 与 500 两个静态实例，
思源黑体为项目常用字子集）。许可证见 `web/packages/fonts/licenses/`（OFL）。字体子集更新后需重新转换。

## 版本（`gradle/libs.versions.toml`，2026-11 稳定版）

| 组件 | 版本 | 用途 |
|---|---|---|
| Gradle | 9.9.0（wrapper，校验和锁定） | 构建 |
| Android Gradle Plugin | 9.5.1 | 内置 Kotlin 支持，模块不再应用 `kotlin-android` |
| Kotlin | 2.4.21 | 语言、Compose 编译器插件、序列化插件 |
| Compose BOM | 2026.09.00 | UI |
| activity-compose / core-ktx / core-splashscreen / lifecycle | 1.13.0 / 1.19.1 / 1.2.0 / 2.11.0 | 入口、启动页 |
| kotlinx.coroutines / kotlinx.serialization | 1.11.0 / 1.12.0 | 异步、契约类型编解码 |
| OkHttp | 5.5.1 | HTTP（选它而不是 Ktor：终端只做客户端，OkHttp 体积小、连接池成熟） |
| DataStore Preferences | 1.3.0 | 小量键值持久化（设备身份）；结构化离线内容用内容包（`files/content`） |
| WorkManager | 2.12.0 | 后台同步任务（已锁版本） |
| Media3 ExoPlayer | 1.11.1 | 视频硬解（已锁版本） |
| MapLibre Native Android | 13.7.1 | 底图瓦片 + PMTiles（已锁版本） |
| ZXing core | 3.5.4 | 设备码二维码 |
| Robolectric / Roborazzi | 4.17 / 1.77.0 | JVM 上跑 Compose 截图测试 |

## 构建

需要 JDK 17 及以上（CI 用 21）、Android SDK 37（compileSdk 37；targetSdk 36、minSdk 28。compileSdk 取 37 是因为当前稳定的 androidx.core 1.19 与 Compose 1.12 要求以 API 37 编译）。

```bash
cd android
./gradlew lint                                            # 静态检查
./gradlew testDebugUnitTest                               # 单元测试（含截图测试的执行）
./gradlew testDebugUnitTest -Proborazzi.test.record=true  # 生成竖横屏截图到 app/build/outputs/roborazzi/
./gradlew assembleDebug                                   # debug APK 到 app/build/outputs/apk/
# release 必须给内容包公钥与正式签名（见下方「签名」），否则构建失败：
ZJ_ANDROID_KEYSTORE=… ZJ_ANDROID_KEYSTORE_PASSWORD=… ZJ_ANDROID_KEY_ALIAS=… ZJ_ANDROID_KEY_PASSWORD=… \
  ./gradlew assembleRelease -Pzhijing.packageKeys=<平台发布公钥 base64>
```

CI 以 `.github/workflows/android.yml`（ubuntu x64）为准：手动触发（workflow_dispatch），跑 lint、单测与截图、debug 构建；仓库变量 `ZJ_PACKAGE_KEYS` 有值时再打 release 冒烟包（debug 签名），
产物 `android-apk`（APK）与 `android-screens`（竖横屏截图）。开发沙箱是 aarch64，本地不保证能跑 Android 构建。

**版本号与签名**：versionName 直接写对外号（如 `ZJ1.0.3`，debug 加 `-dev`）；versionCode = 主 × 1,000,000 + 次 × 10,000 + 修补 × 100 + 构建序号（0–99，默认 0，可用 `-Pzhijing.build=` 或 `ZJ_BUILD` 指定）。release 签名的四个值只从环境变量或 `-P` 属性读，
钥匙文件不进仓库；缺签名或缺内容包公钥时 release 构建直接失败。细则见 [版本与发布规范 §6](../docs/版本与发布规范.md)。

## 服务器地址

- 构建时默认：`./gradlew assembleRelease -Pzhijing.serverUrl=https://<后台域名>`（写进 `BuildConfig.ZJ_SERVER_URL`）。地址要带后台实际对外端口：未备案期间后台只开 8443，写 `https://<后台域名>:8443`；备案切到 443 后写 `https://<后台域名>`。为空时设备码页显示「还没有配置服务器地址」。
- 现场覆盖（私有化部署常用）：U 盘根目录放 `zhijing-net.json`，或扫码配网网页里填「服务器地址」。覆盖值持久化，优先于构建默认值；激活后终端固定使用激活时的地址。
- 现场修改（换服务器不用重装）：激活页长按品牌 Logo 5 秒、或维护页解锁后点「服务器地址」，先过维护密码（没设过先现场设 4–6 位，只存 SHA-256 摘要），填地址后必须先通过 `<地址>/healthz`（200 且返回知径的 `{"status":"ok"}`）才能保存；失败给大白话原因（找不到地址 / 连不上 / 证书不对 / 不是知径服务器），不保存。「恢复默认」先测构建默认地址再清覆盖地址；已激活设备保存新地址后清掉旧凭据、回到设备码页重新认领。
- 地址整理（`core/server/ServerUrls.complete`）：没写协议时私网 IP 补 `http`、其余补 `https`；没写端口补默认 `8443`；去首尾空格、结尾斜杠与误粘的 `/v1` 等路径；公网地址必须是 https（http 只允许私网，局域网私有化部署用）。
- 自动发现（`core/server/LanDiscovery`）：没配地址时，服务器设置页过维护密码后自动找——先 mDNS/NSD 浏览 `_zhijing._tcp`（`core/server/NsdLanBrowser`），再对本机 IPv4 的 /24 逐个试端口表 `DiscoveryPorts.TABLE`（8443 先 https 后 http，443 https，3000 / 8080 http），每条 `/healthz` 最多 2 秒、同时最多 16 条、整轮最多 30 秒、离开页面即取消；结果按延迟排序，点一张填进地址栏再走上面那套 `/healthz` 检查。找不到时给「手动输入」。后端若要被秒发现，可在 mDNS 里宣告 `_zhijing._tcp`（未改后端）。
- 网关地址：令牌响应的 `gatewayUrl` → 激活结果的 `gatewayUrl` → api 同域 `/v1/device/connect`（http→ws、https→wss）。

`zhijing-net.json`（两项都可省略，但不能都没有；`security` 省略时有密码按 WPA2、无密码按开放网络）：

```json
{ "wifi": { "ssid": "游客中心", "password": "8 到 63 位", "security": "WPA2", "hidden": false }, "server": "https://zj.example.com" }
```

## 激活与长连接

- 首次启动在 Android Keystore 生成 ECDSA P-256 设备密钥（优先 StrongBox，没有降级 TEE），私钥不出芯片；注册上报硬件信息与公钥，领 8 位设备码，长轮询等后台认领，到期前 1 分钟自动重新注册换码。
- 「使用激活码」：12 位，大键盘只有字母表里的 32 个字符；容忍小写、空格、连字符，含 0 / O / 1 / I 时明确提示核对标签；输错 5 次冷却 10 分钟（服务端限流时间更长时以服务端为准）。
- 激活结果（设备 ID、凭据 ID、项目、设备位、网关地址）用 Keystore AES-GCM 加密存进 DataStore；令牌只在内存。
- 长连接：签名换令牌（时间戳按校准后的服务器时间）→ `Authorization: Bearer` 连网关 → 收到 hello 才算在线，按服务端给的周期发心跳；到期前 5 分钟 `auth.refresh`；断开按关闭码处理（4401 换令牌重连、4403 清凭据回设备码页、4409 不抢回、4429 至少等 30 秒、1012 退避重连），网络恢复立即重连；指令按 ID 去重（最近 500 条落盘）。令牌、pollToken、Wi‑Fi 密码不进日志。
- 凭据轮换（`core/credentials/CredentialRotation.kt`）：从上次轮换（没有则激活时间）起满 30 天，或收到 `rotateCredentials` 指令时，在新的 Keystore 别名下生成新密钥，旧私钥与新私钥各签同一原文调 `device-auth/rotate`；成功后把新凭据 ID、密钥别名、轮换时间写回加密凭据，删旧密钥，用新凭据换令牌并 `auth.refresh`（长连接不断）。失败删掉新密钥，旧凭据照常可用。连上后 1 分钟查一次是否到期，之后每小时查。已知窗口：服务端已换凭据、终端写盘前断电，只剩已吊销的旧凭据，需重新激活。
- 内容对账（`core/content/ContentReconciler.kt`）：每次连上（进程里第一次为 `boot`，之后 `reconnect`）与收到「刷新内容」（`command`）时，把当前内容哈希报给 `device-auth/content`；要更新时 api 下发 `updateContent`、网关推送，终端按指令 ID 去重执行。
- 离线心跳补报（`core/gateway/OfflineHeartbeats.kt`）：失联后每 5 分钟记一条心跳样本（最多 288 条约 24 小时，超出从最旧的丢并计数），重连后作为 `offlineSummary` 事件一次补交；只在内存，离线期间重启的样本不保留（`reboots` 报 null）。

## 远程指令与降级

| 指令 | 实现 | 做不到时 |
|---|---|---|
| 重启 | Device Owner `DevicePolicyManager.reboot`，先回执再重启 | 非 Device Owner：`rejected`（not_device_owner） |
| 截屏 | PixelCopy 截自身窗口，按 maxWidth 等比缩小（不放大），JPEG（质量 85）PUT 到 `uploadUrl`；网络错与 5xx 重试 2 次，4xx 不重试；回执 `{uploaded, width, height, bytes}` | `uploadUrl` 为 null（旧 api）：小图（≤640 宽、≤120 KB）内联进回执 `result.image` |
| 音量 / 亮度 | 媒体音量；亮度 Device Owner `setSystemSetting` → WRITE_SETTINGS → 只调导览窗口 | 回执 `result.method` 说明用的哪种 |
| 开 / 关屏 | 软关屏：黑色遮罩 + 窗口亮度最低（长连接不中断） | 切背光需主板 SDK |
| 定时开关机 | 计划存本地，闹钟到点软关屏 / 亮屏；硬件开关机经 hal | 默认 hal 不支持：`result.hardwarePower = "unsupported"` |
| 更新内容（updateContent） | 网络下发：差分优先、Range 续传、校验、双槽切换，阶段进度回执（见下「网络下发」） | 失败回 `failed` + 错误键（后台按错误目录给原因与下一步） |
| 刷新内容 | 按期望版本对账（`device-auth/content`，`trigger: command`），回执 `{state, releaseSeq, contentHash, commandId}`；要更新时由随后推来的 `updateContent` 执行 | 查询失败回 `failed`（reconcile_failed / network） |
| 轮换凭据 | 立即双签轮换，回执 `{credentialId, rotatedAt}`；在线续期不断线 | 服务端拒绝回 `failed`（rotate_failed），旧凭据不受影响 |

## 设备要求与装机

- Android 9–16（API 28–36），竖屏或横屏一体机，720p–4K。
- **正式装机（推荐）**：恢复出厂、跳过账号后，`adb install` 再执行
  `adb shell dpm set-device-owner com.zhijing.terminal/.kiosk.ZhijingAdminReceiver`。成为 Device Owner 后：LockTask 锁定（Home / 最近任务 / 通知 / 状态栏都不可用）、固定为默认桌面、关锁屏、插电常亮、自动授予定位 / 附近 Wi‑Fi 设备 / 存储权限、可远程重启、可直接配置 Wi‑Fi、开机自启与看门狗拉起不受 Android 10+ 后台启动限制。
- **普通安装（降级）**：把知径设为默认桌面（HOME）。没有 LockTask（游客可能用系统手势离开，HOME 会把导览拉回）；Android 10+ Wi‑Fi 只能提交「网络建议」由人在通知里确认，或打开系统 Wi‑Fi 面板；不能远程重启；亮度没有 WRITE_SETTINGS 时只调窗口亮度。
- Android 11+ 要读 U 盘配网文件：`adb shell appops set com.zhijing.terminal MANAGE_EXTERNAL_STORAGE allow`。
- Android 12+ 精确闹钟（定时开关机、崩溃 2 秒拉起）：12–13 需授权（Device Owner 可在设置里给），14+ 用 USE_EXACT_ALARM；都没有时退到普通闹钟，可能晚几分钟。
- **看门狗**：独立进程 `:watchdog` 的前台服务每 3 秒检查主进程，不在就拉起导览；每分钟闹钟兜底拉起看门狗本身。
- **维护入口**：屏幕四角按 左上 → 右上 → 右下 → 左下 各连点 3 次（10 秒内），输入维护密码后可进 Wi‑Fi、系统设置、退出锁定。维护密码目前是本地占位：构建时 `-Pzhijing.maintenancePin=<4–6 位>`（只存摘要）；没配置时维护页只显示说明，需用 `adb shell am task lock stop` 退出锁定。后台下发一次性维护码随后续版本。

## 配网

- **扫码配网**：终端开本地热点（随机名称与密码），屏幕显示两张码：① 手机连热点 ② 打开终端内置的配网网页（`http://<热点地址>:8899/`），填 Wi‑Fi 名称、密码（可选服务器地址），提交后终端关热点并连接。需要定位（9–12，且系统定位开着）或附近 Wi‑Fi 设备权限（13+），Device Owner 自动授予；部分单天线主板开热点时不能同时连 Wi‑Fi。
- **Wi‑Fi 大键盘**：扫描列表 + 全键盘（字母 / 大写 / 符号，键高 ≥ 88）。Android 9 与 Device Owner 直接配置连接；Android 10+ 普通安装走网络建议（系统通知确认）或系统 Wi‑Fi 面板。
- **U 盘配网**：插入后 5 秒内自动读取根目录 `zhijing-net.json`，写入服务器地址并连接 Wi‑Fi；联网引导页显示读取结果。

## 真机验收清单（I5，CI 覆盖不到）

1. 未激活终端放置 10 分钟：设备码自动更换，旧码在后台认领报「设备码不存在或已过期」。
2. 后台认领设备码 / 终端输入激活码：2 秒内出现激活成功页，随后「已连接设备网关」。
3. 激活码连续输错 5 次：进入 10 分钟冷却并显示倒计时。
4. 拔网线再插回：10 秒内重新上线；后台下发重启 / 截屏 / 音量 / 亮度 / 关屏 / 开屏 / 开关机计划，每条都有回执；重复下发同一指令只执行一次。
5. 后台吊销：10 秒内终端断开并回到设备码页。
6. `adb shell am kill` / `kill` 主进程：5 秒内导览重新出现；Device Owner 下游客无法退出（Home、最近任务、下拉通知都无效）。
7. 只插 U 盘或只用手机扫码完成联网，终端上不打字。

## 图标与启动页

`app/src/main/res/` 下的自适应图标（`mipmap-anydpi-v26/ic_launcher*.xml`：朱砂底 + 白色小径，含 Android 13 单色图标）、
启动页（`values/themes_splash.xml`：黛蓝底 + 「径印」居中，Android 12 SplashScreen）由 `web/packages/icons` 生成，勿手改。
点位图标 `drawable/ic_poi_*.xml` 源在 `docs/assets/terminal-icons/`；联网方式图标 `drawable/ic_net_*.xml` 为手写，同一风格（24 网格、线宽 2）。

## 内容包与导览

格式见 [内容包格式](../docs/内容包格式.md)。

- **信任的签名公钥**：`-Pzhijing.packageKeys=<base64>[,<base64>]`；debug 不给时信任开发密钥（keyId `ef2bfba6b870c56f`，私钥只在开发机 `web/.env`）。**release 不给、或含开发公钥时构建失败。**
- **装内容**：U 盘根目录放 `zhijing-content.zip`（完整包）或 `zhijing-content-delta.zip`（差分包），插上 5 秒内导入；校验全过才切换，失败保持当前版本（`adb logcat -s ContentSync` 看原因）。Android 11+ 读 U 盘同样需要 `MANAGE_EXTERNAL_STORAGE`（见上）。
- **存储**：`files/content/slots/{a,b}` 双槽 + `files/content/blobs` 内容寻址共享 + `state.json`（临时文件 + fsync + rename）。
- **底图渲染**：正式用 MapLibre Native，栅格源 `pmtiles://file://<绝对路径>` 直接读包里的 PMTiles（不复制、不联网）；MapLibre 初始化失败时退到 Compose 后备渲染器（`TileMapEngine`，自己读 PMTiles 解码瓦片）。点位、「您在这里」由 Compose 叠加层按同一相机画（中文名称牌进 symbol 层要等 glyph PBF 随包下发）。
- **截图**：`GuideScreenshotTest` 用 `src/test/resources/fixture-v1.zip`（打包工具从端到端测试项目真实生成）走完整导入流程后渲染，产物 `android-m3-*.png`。

## 网络下发

后台「发布 → 下发」后，网关给终端发 `updateContent` 指令（参数 `UpdateContentParams`：目标版本序号与内容哈希、完整包与若干差分包的限时签名地址、`switchWhen`、`maxBytesPerSecond`）。终端（`ContentUpdater` + `RangeDownloader`，在 `:core/content`）按下面的顺序处理：

1. **已是目标**（当前槽内容哈希 = 目标）→ 直接回成功，`via = none`。
2. **回滚**（上一槽就是目标）→ 不下载，复核签名后翻回上一槽（秒切），`via = none`；回执只有一条 `switching`。
3. **选包**：有差分包的 `baseContentHash` 等于当前槽内容哈希就下差分，否则下完整包。
4. **下载**到 `files/content-download/<sha256>.part`：每次 `Range: bytes=<已有>-`，断线自动续传；进程被杀 / 整机重启后同一个包（按 SHA-256）从已下字节继续；连续 3 次没有任何进展回 `DOWNLOAD_FAILED`。开始前查空间：剩余要下的字节 + 整包大小（解包落盘）放不下回 `DISK_FULL`。`maxBytesPerSecond` 限速。下完比对整包 SHA-256（`HASH_MISMATCH`，坏文件删掉）。
5. **预检**（`PackageStore.precheck`）：验签、内容哈希与下发要求一致、差分基线等于当前版本。差分基线不符（`DELTA_BASE_MISMATCH` / `DELTA_NO_BASE`）自动改下完整包。
6. **空闲时切换**（`switchWhen = idle`）：等「没人在用」——屏保中，或主界面干净（首页、默认语言、没有选中与搜索）且 10 秒无操作；导览界面不在前台也算空闲。
7. **切换**：交给 `PackageStore` 导入（逐文件哈希 → 备用槽 → 原子翻转 → 自检，失败翻回），主界面随 `ContentSync.content` 热重载，不重启 App。

**回执**：`received` → `progress`（`{stage, via, bytes, total}`：`downloading` 每 5% 或 2 秒最多一次、`verifying`、`waiting_idle`、`switching`）→ `succeeded`（`{contentHash, releaseSeq, via}`）或 `failed`（`error.code` 是错误键）。中间进度只在在线时发；最终回执离线时排队，上线补发。更新内容是长任务：不受 60 秒指令超时（上限 24 小时）、不随一次断线取消；执行中进程没了，同一指令再次下发时重新执行（从断点续传），不回 `interrupted`。新的下发进来时，进行中的那次在下一块数据处停下（`SUPERSEDED`），已下部分保留复用。

**心跳**：`contentVersion = "v<序号> <内容哈希前 12 位>"`，没有内容为 null。

**错误键**：`DOWNLOAD_FAILED`、`DISK_FULL`、`HASH_MISMATCH`、`SIGNATURE_INVALID`、`KEY_UNKNOWN`（包存储的 `SIGNATURE_UNTRUSTED`）、`FORMAT_UNSUPPORTED`、`FILE_MISSING`、`DELTA_BASE_MISMATCH`、`SWITCH_FAILED`（包存储的 `SELF_CHECK_FAILED`，已自动翻回）、`PACKAGE_INVALID`、`PACKAGE_UNREADABLE`、`SUPERSEDED`。

### 故障排查

| 现象 | 看什么 / 怎么办 |
|---|---|
| 一直停在「下载中」 | `adb logcat -s ContentUpdater`；终端网络（心跳里的 network）；限速是否太低。断网恢复后会自己续传，不用重发 |
| `DOWNLOAD_FAILED` | 连续 3 次没进展：多半是网络或签名链接过期（指令有效期 7 天）。后台点「重试」会生成新链接，已下部分按哈希复用 |
| `DISK_FULL` | 设备详情的可用存储；需要「剩余下载量 + 整包大小」。`adb shell du -sh /data/data/com.zhijing.terminal/files/content*` 看占用；旧版本只保留上一版 |
| `HASH_MISMATCH` | 传输损坏或 CDN 缓存了旧文件：坏文件已删，重试会从头下载；反复出现查中间代理 |
| `KEY_UNKNOWN` / `SIGNATURE_INVALID` | 终端内置公钥（`-Pzhijing.packageKeys`）与平台发布密钥不一致；开发包不能装到正式构建上 |
| 一直「等空闲切换」 | 有人在用或界面停在非首页；闲置计时到点会回首页，10 秒后切换。急用就用「立即切换」重发 |
| 回滚没秒切 | 上一槽不是目标版本（中间又更新过）：会按正常流程下载目标版本 |
| 下载区残留 | `files/content-download` 只留当前与最近 2 个包，其余在下次下载前清掉 |

下载地址是限时签名链接：不写日志、不落盘（断点续传只靠 `.part` 文件本身）。

## 下载 / 刷新内容进度页（阶段 A）

`ui/screens/ContentProgressScreen.kt`（竖横屏）：总进度（下载 80% / 逐文件校验 15% / 切换 5%，单调推进）、当前文件、已下载、速度与剩余时间（5 秒滑动窗口，样本不够显示「估算中」）、逐文件校验计数、重试倒计时与失败原因。
首个版本下载时代替「已激活」页；维护页「刷新内容」打开本页并对账，结束 10 秒后回导览。已有内容时后台更新静默进行、空闲时热切换，不弹本页。
失败按指数退避重试（1 s 起翻倍，单次不超过 30 s，连续 3 次无进展放弃，有进展清零）；切换失败保留旧内容。进度模型在 `:core/content/ContentSyncProgress.kt`。

## 讲解离线播放（阶段 B）

- 详情页播放条：播放 / 暂停、可拖动进度、已播 / 总长、倍速（1.0 → 1.25 → 1.5 → 0.75）；无障碍「语音播报」开着时打开详情自动放。
- 只放内容包里的本地音频（断网照常）：`:core/content/NarrationSelect` 沿回退链到默认语种、同语种 opus → mp3，只认本地在的文件（被回收或损坏的跳过）；回退时标「暂无韩文讲解，播放英文」；都没有不出播放条。
- 换语言时在放的讲解换成新语种音轨；离开详情、换点位、回首页（含闲置清理）、进屏保都停。播放器是 Media3 ExoPlayer（`guide/Narration.kt`），讲解与常用语共用。

## 常用语（「对话」最小版，阶段 C）

- 内容包带 `phrases.json`（v1.3）时顶栏出现「常用语」：方向切换「游客说 / 工作人员说」、分类标签、短语列表；点一句大字显示并朗读，小字是列表语种原文。
- 「游客说」读默认语种给工作人员听，「工作人员说」读游客语种；音频跟大字实际显示的语种走、不跨语种，该语种没有本地音频就不播并提示「请看屏幕」（`:core/content/PhraseBoard`，文字与音频规则复用 `PhraseSelect`）。
- 闲置回首页、关掉本页、换语言或方向都停播并清掉刚点的那条。没有识别 / 翻译模型，不收音。
- 截图：`GuidePhrasesScreenshotTest`（夹具 `fixture-v13.zip`，产物 `android-m3-phrases-*.png`）；讲解见 `GuideNarrationScreenshotTest`。

## 现状与下一步

当前版本 `ZJ1.0.4`（versionCode 1000400）。一期（核心导览）已完成并上线；二期与三期在 `dev` 上继续。

已完成（一期基座）：工程骨架、三模块、启动页 / 联网引导 / 设备码三屏（竖横屏）、Kiosk 基础、单测与截图。
已完成（一期设备闭环）：激活客户端（两种路径）、加密凭据、网关长连接与指令执行、健康上报、Device Owner + LockTask、看门狗、维护入口、Wi‑Fi 大键盘、扫码配网、U 盘配网；截图测试覆盖设备码 / 激活码 / 冷却 / 激活成功 / Wi‑Fi 键盘 / 扫码配网（竖横屏）。
已完成（一期内容与发布）：内容包 v1 管理（验签、双槽、回滚、差分、U 盘导入）与导览主界面（竖横屏首页、分类、附近、语言回退、搜索、详情、屏保、闲置清理）；网络下发（差分优先、Range 断点续传、限速、空间预检、等空闲切换、回滚本地切回、阶段回执、心跳内容版本）。
已完成（设备加固）：凭据 30 天轮换（双签，指令可立即轮换）、刷新内容按期望版本对账（开机、重连、指令）、离线心跳补报、截屏原图 PUT 上传（重试）；JVM 单测见 `core/src/test/.../credentials/CredentialRotationTest.kt`、`content/ContentReconcilerTest.kt`、`gateway/OfflineHeartbeatsTest.kt`、`network/ScreenshotUploadTest.kt`。
已完成（一期「内容到听」）：下载 / 刷新内容进度页、讲解离线播放（本地文件逐格式逐语种回落）、常用语点选对话（无模型降级）；`:core` 单测 `NarrationSelectTest`、`PhraseBoardTest`、`PhraseFixtureTest`。
已完成（二期第一批）：扫码 / 6 位短码激活、局域网自动找服务器、大图大视频稳定、点位详情重排、类型名称多语种、新视觉与对象化控件、待机长卷与底图 2.5D 样板（lab 内，未接正式页面）。
未做：BLE 配网、后台一次性维护码、后台设备位下发屏幕尺寸、离线样本落盘（跨重启保留）。历史偏离记录见 git 历史。
