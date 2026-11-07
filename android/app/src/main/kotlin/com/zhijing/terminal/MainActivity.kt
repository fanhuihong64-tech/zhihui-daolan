package com.zhijing.terminal

import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.LaunchedEffect
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import com.zhijing.terminal.device.CurrentActivity
import com.zhijing.terminal.device.ScreenControl
import com.zhijing.terminal.kiosk.KioskWindow
import com.zhijing.terminal.ui.TerminalRoot
import com.zhijing.terminal.ui.screens.NetworkGuideActions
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
        val actions = NetworkGuideActions(
            openWifi = { openSettings(Settings.ACTION_WIFI_SETTINGS) },
            // 有线网络没有公开的设置入口，进「网络与互联网」总页
            openEthernet = { openSettings(Settings.ACTION_WIRELESS_SETTINGS) },
            openCellular = { openSettings(Settings.ACTION_DATA_ROAMING_SETTINGS) },
        )
        setContent {
            LaunchedEffect(Unit) {
                combine(ScreenControl.screenOff, ScreenControl.windowBrightness) { off, level -> off to level }
                    .collect { (off, level) -> applyWindowBrightness(if (off) 0f else level) }
            }
            TerminalTheme {
                TerminalRoot(app.graph, app.controller, actions)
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
