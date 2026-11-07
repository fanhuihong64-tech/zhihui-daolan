# 知径 · 安卓端（android）

零配置导览终端（Kotlin 原生壳 + 同源渲染层）。M1 正式开发，minSdk 待首批硬件确定。

- `app/` 终端 App：启动、配网、设备码、激活、Kiosk、看门狗
- `core/` 同步引擎、空间引擎、设备协议（协议类型由 web 契约自动生成，勿手改）
- `hal/` 硬件抽象层与主板 SDK 适配插件

详见 [产品与架构总纲 · 第 2、4 节](../docs/产品与架构总纲.md)。

## 图标与启动页

`app/src/main/res/` 下的自适应图标（`mipmap-anydpi-v26/ic_launcher*.xml`：朱砂底 + 白色小径，含 Android 13 单色图标）、
启动页（`values/themes_splash.xml`：黛蓝底 + 「径印」居中，Android 12 SplashScreen）由 `web/packages/icons` 生成，勿手改。
