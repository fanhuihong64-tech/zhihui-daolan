package com.zhijing.terminal

import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.LaunchedEffect
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import com.zhijing.terminal.device.CurrentActivity
import com.zhijing.terminal.guide.map.LocalMapEngine
import com.zhijing.terminal.guide.map.MapEngine
import com.zhijing.terminal.guide.map.MapLibreEngine
import com.zhijing.terminal.guide.map.TileMapEngine
import com.zhijing.terminal.device.ScreenControl
import com.zhijing.terminal.kiosk.KioskPolicy
import com.zhijing.terminal.kiosk.KioskWindow
import com.zhijing.terminal.kiosk.WatchdogService
import com.zhijing.terminal.ui.HostActions
import com.zhijing.terminal.ui.TerminalRoot
import com.zhijing.terminal.ui.theme.TerminalTheme
import kotlinx.coroutines.flow.combine

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        // 系统启动页（Android 12+ 原生，9–11 由 core-splashscreen 模拟），Compose 首帧接着画同一外观
        installSplashScreen()
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        KioskWindow.apply(this)

        val app = application as ZhijingApplication
        app.controller.start()
        WatchdogService.start(this)
        val host = HostActions(
            openWifiSettings = {
                // Android 10+ 用系统 Wi‑Fi 面板（浮在导览之上，不离开 Kiosk）；更早的版本进设置页
                openSettings(if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) Settings.Panel.ACTION_WIFI else Settings.ACTION_WIFI_SETTINGS)
            },
            // 有线网络没有公开的设置入口，进「网络与互联网」总页
            openEthernetSettings = { openSettings(Settings.ACTION_WIRELESS_SETTINGS) },
            openCellularSettings = { openSettings(Settings.ACTION_DATA_ROAMING_SETTINGS) },
            openSystemSettings = { openSettings(Settings.ACTION_SETTINGS) },
            exitKiosk = { KioskPolicy.exit(this) },
        )
        val mapEngine: MapEngine = runCatching {
            org.maplibre.android.MapLibre.getInstance(applicationContext)
            MapLibreEngine
        }.getOrElse { TileMapEngine }
        setContent {
            LaunchedEffect(Unit) {
                combine(ScreenControl.screenOff, ScreenControl.windowBrightness) { off, level -> off to level }
                    .collect { (off, level) -> applyWindowBrightness(if (off) 0f else level) }
            }
            TerminalTheme {
                // 正式渲染器 MapLibre Native；初始化失败（如主板 ABI 不受支持）退到 Compose 后备渲染器
                androidx.compose.runtime.CompositionLocalProvider(LocalMapEngine provides mapEngine) {
                    TerminalRoot(app.graph, app.controller, host)
                }
            }
        }
    }

    /** null = 跟随系统亮度 */
    private fun applyWindowBrightness(level: Float?) {
        val attrs = window.attributes
        attrs.screenBrightness = level?.coerceIn(0f, 1f) ?: WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
        window.attributes = attrs
    }

    override fun onResume() {
        super.onResume()
        CurrentActivity.set(this)
        // Device Owner 下进入 LockTask 并固定为桌面；普通安装不做任何事（见 KioskPolicy）
        KioskPolicy.enter(this)
    }

    override fun onPause() {
        CurrentActivity.set(null)
        super.onPause()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) KioskWindow.apply(this)
    }

    private fun openSettings(action: String) {
        val intent = Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            // 部分一体机 ROM 裁掉了单项设置页，退到设置首页
            runCatching { startActivity(Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        }
    }
}
