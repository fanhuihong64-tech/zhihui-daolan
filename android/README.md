# 知径 · 安卓端（android）

景区导览大屏终端（Kotlin + Jetpack Compose 原生壳）。竖屏与横屏同等完整，兼容 Android 9–16（API 28–36）。
设计依据：[终端体验设计](../docs/终端体验设计.md)、[产品与架构总纲 · 第 2、4 节](../docs/产品与架构总纲.md)。

## 结构

| 模块 | 内容 | 依赖 |
|---|---|---|
| `app/` | 终端 App：Compose 入口与终端主题、首次启动流程（启动页 → 网络判断 → 联网引导 / 设备码）、Kiosk（全屏沉浸、常亮、开机自启、崩溃自动重启） | `:core`、`:hal` |
| `core/` | 设计 token（`generated/ZjTokens.kt` 生成物 + `design/TerminalTokens.kt` 终端 token）、自适应规则 `design/TerminalScale.kt`、设备身份（设备 ID + 8 位设备码，DataStore 持久化）、激活接口、离线包管理接口、HTTP 客户端；契约生成的 Kotlin 类型放 `contract/generated/` | 无 |
| `hal/` | 硬件抽象：屏幕信息（像素、dpi、报告的物理尺寸）、网络状态、亮度音量、定时开关机；各接口都有默认实现，主板 SDK 适配以插件替换 | 无 |

依赖方向 `app → core`、`app → hal`，`core` 与 `hal` 互不依赖。

### 自适应规则（`TerminalScale`，有单测）

- 设计单位按短边 1080 归一：`density = 短边像素 / 1080`，在 `TerminalTheme` 里覆盖 `LocalDensity`，于是 1 设计单位 = 1 dp；720p ×0.667、1080p ×1、4K ×2。不用系统报告的 dpi。
- 字号系数按屏幕对角线英寸取表（32:1.15、43:1.0、55:1.0、65:0.92、75:0.88、86:0.85），档间线性插值，小于 32 寸沿 32→43 外推，钳制 0.85–1.25；通过 `Density.fontScale` 作用于 sp 文字，图标用 `TerminalMetrics.icon()` 同步缩放，不改栅格。尺寸来自后台设备位（M1），未知时取 1.0。
- 布局按宽高比：<0.50 超高竖屏、0.50–0.80 竖屏、0.80–1.25 方屏（用横屏布局）、1.25–2.10 横屏、>2.10 超宽。

### 终端 token

`TerminalTokens` 能取自 `ZjTokens` 的都取自那里（黛蓝 `brandNight`、朱砂 `accentFill / accentPrimary`、`status.*` 等）；
终端体验设计 §10.6 里 tokens 包还没有的黛蓝色阶（dai.800 / 100 / 300 / 400）和终端字号、触控、圆角、安全边距暂定义在本文件，
等 `web/packages/tokens/tokens.source.json` 加上 `terminal` 组后改为生成物。朱砂只给设备码（本屏唯一关键数字）与品牌标。

### 字体

`app/src/main/res/font/` 的 TTF 由 `web/packages/fonts/files/` 的 WOFF2 转出（fontTools；Geist / Geist Mono 可变字体取 400 与 500 两个静态实例，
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
| DataStore Preferences | 1.3.0 | 小量键值持久化（设备身份）；结构化离线内容在 M1 再定 |
| WorkManager | 2.12.0 | 后台同步任务（M1 接入，已锁版本） |
| Media3 ExoPlayer | 1.11.1 | 视频硬解（M1 接入，已锁版本） |
| MapLibre Native Android | 13.7.1 | 底图瓦片 + PMTiles（M1 接入，已锁版本） |
| ZXing core | 3.5.4 | 设备码二维码 |
| Robolectric / Roborazzi | 4.17 / 1.77.0 | JVM 上跑 Compose 截图测试 |

## 构建

需要 JDK 21、Android SDK 37（compileSdk 37；targetSdk 36、minSdk 28。compileSdk 取 37 是因为当前稳定的 androidx.core 1.19 与 Compose 1.12 要求以 API 37 编译）。

```bash
cd android
./gradlew lint                                            # 静态检查
./gradlew testDebugUnitTest                               # 单元测试（含截图测试的执行）
./gradlew testDebugUnitTest -Proborazzi.test.record=true  # 生成竖横屏截图到 app/build/outputs/roborazzi/
./gradlew assembleDebug assembleRelease                   # APK 到 app/build/outputs/apk/
```

CI 以 `.github/workflows/android.yml`（ubuntu x64）为准：`android/**` 变更时触发，跑 lint、单测与截图、debug 与 release 构建，
产物 `android-apk`（APK）与 `android-screens`（竖横屏截图）。开发沙箱是 aarch64，本地不保证能跑 Android 构建。

**签名**：release 包暂用 debug 签名，只用于装机验证，不能上架或给客户。正式签名（密钥库放 CI 机密）随发布流程补上，见 [版本与发布规范](../docs/版本与发布规范.md)。

## 设备要求与装机

- Android 9–16（API 28–36），竖屏或横屏一体机，720p–4K。
- 正式装机：把知径设为默认桌面（App 声明了 HOME 类别），或用 `adb shell dpm set-device-owner com.zhijing.terminal/<DeviceAdminReceiver>` 成为 Device Owner 后开启 LockTask（Device Owner 接收器在 M1 加入）。
  这两种方式下开机自启、崩溃后拉起不受 Android 10+ 后台启动限制；普通安装时开机自启可能被系统拦截。
- 权限：网络、网络状态、开机广播。调系统亮度需要 WRITE_SETTINGS（Device Owner 下可授予），否则亮度接口如实返回不生效。

## 图标与启动页

`app/src/main/res/` 下的自适应图标（`mipmap-anydpi-v26/ic_launcher*.xml`：朱砂底 + 白色小径，含 Android 13 单色图标）、
启动页（`values/themes_splash.xml`：黛蓝底 + 「径印」居中，Android 12 SplashScreen）由 `web/packages/icons` 生成，勿手改。
点位图标 `drawable/ic_poi_*.xml` 源在 `docs/assets/terminal-icons/`；联网方式图标 `drawable/ic_net_*.xml` 为手写，同一风格（24 网格、线宽 2）。

## 现状与下一步

已完成（M0）：工程骨架、三模块、启动页 / 联网引导 / 设备码三屏（竖横屏）、Kiosk 基础、单测与截图。
未做（M1）：扫码配网（临时热点 / BLE）与 U 盘配网（界面已在，显示「暂不可用」）、Wi‑Fi 大键盘直连、激活服务（设备网关长连接，目前显示「等待连接激活服务」）、
设备码轮换、「使用激活码」入口、下载内容页与离线包实现、Device Owner 接收器与 LockTask、看门狗、后台设备位下发屏幕尺寸。
