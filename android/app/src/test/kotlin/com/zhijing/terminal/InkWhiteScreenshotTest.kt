package com.zhijing.terminal

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import com.zhijing.core.activation.ActivationUi
import com.zhijing.core.design.TerminalTokens
import com.zhijing.core.device.DeviceCodeGenerator
import com.zhijing.core.gateway.GatewayState
import com.zhijing.hal.DeviceHardware
import com.zhijing.hal.NetworkStatus
import com.zhijing.hal.Transport
import com.zhijing.terminal.guide.UpdateNotice
import com.zhijing.terminal.ui.components.TerminalHeader
import com.zhijing.terminal.ui.screens.ActivatedScreen
import com.zhijing.terminal.ui.screens.ActivationCodeScreen
import com.zhijing.terminal.ui.screens.CodeFeedback
import com.zhijing.terminal.ui.screens.DeviceCodeScreen
import com.zhijing.terminal.ui.screens.MaintenanceActions
import com.zhijing.terminal.ui.screens.MaintenanceScreen
import com.zhijing.terminal.ui.theme.TerminalTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import kotlin.random.Random

/**
 * v0.8 墨白版式截图（A2 / A1 / A3）：安装、激活、维护各页用墨白主题，径印取墨色与反白版，
 * 激活成功页并入品牌 Logo 与欢迎语，内容更新轻提示。产物 build/outputs/roborazzi/android-ink-*.png。
 * 沙箱是 aarch64，Robolectric 原生图形跑不了，这组用例留给 x64（CI 或开发机）跑：
 * `./gradlew :app:testDebugUnitTest --tests 'com.zhijing.terminal.InkWhiteScreenshotTest'`。
 * 项目名、设备位名、欢迎语与 Logo 是测试夹具；Logo 由测试现画一张纯色字标位图，不带任何真实品牌。
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class InkWhiteScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private val code = DeviceCodeGenerator(Random(20261111)).next()
    private val now = 1_762_819_200_000L
    private val waiting = ActivationUi.Waiting(
        deviceCode = code,
        claimUrl = "https://zhijing.example/devices/claim?code=$code",
        rotatesAtMs = now + 9 * 60_000L,
    )
    private val lan = NetworkStatus(Transport.ETHERNET, online = true, validated = true, ipv4 = "192.168.1.20")

    private fun info(resolution: String) = DeviceHardware.current().let {
        TerminalInfo(
            model = it.displayName,
            androidRelease = "Android ${it.androidRelease}",
            resolution = resolution,
            appVersion = BuildConfig.VERSION_NAME,
            contentVersion = "v3",
        )
    }

    private val maintenance = MaintenanceActions({}, {}, {}, {}, {}, {}, {}, onServerSettings = {}, onRefreshContent = {})

    /** 夹具 Logo：墨色圆角块 + 白色横条，宽 4:1，模拟浅底版字标 */
    private fun fixtureLogo(): File {
        val bmp = Bitmap.createBitmap(480, 120, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        val ink = Paint().apply { color = Color.rgb(0x17, 0x17, 0x15); isAntiAlias = true }
        canvas.drawRoundRect(0f, 0f, 120f, 120f, 24f, 24f, ink)
        canvas.drawRect(152f, 28f, 470f, 52f, ink)
        canvas.drawRect(152f, 72f, 380f, 92f, ink)
        val f = File.createTempFile("brand-logo", ".png")
        f.outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
        return f
    }

    private fun shoot(name: String, content: @androidx.compose.runtime.Composable () -> Unit) {
        compose.mainClock.autoAdvance = false
        compose.setContent { TerminalTheme(colors = TerminalTokens.Light) { content() } }
        compose.mainClock.advanceTimeBy(1_000)
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/android-ink-$name.png")
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun deviceCodePortrait() = shoot("device-code-portrait") {
        DeviceCodeScreen(waiting, lan, info("1080×1920"), now, onServerSettings = {}, onUseActivationCode = {})
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun deviceCodeLandscape() = shoot("device-code-landscape") {
        DeviceCodeScreen(waiting, lan, info("1920×1080"), now, onServerSettings = {}, onUseActivationCode = {})
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun activationCodePortrait() = shoot("activation-code-portrait") {
        ActivationCodeScreen("Q7KM4P2", null, false, now, info("1080×1920"), {}, {}, {}, {}, {})
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun activationCodeLandscape() = shoot("activation-code-landscape") {
        ActivationCodeScreen("Q7KM4P2XHD9R", CodeFeedback.Invalid(3), false, now, info("1920×1080"), {}, {}, {}, {}, {})
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun activatedWaitingPortrait() = shoot("activated-waiting-portrait") {
        ActivatedScreen("测试项目", "东门入口 1 号屏", GatewayState.Online("s", now), false, lan, info("1080×1920"), now)
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun activatedBrandPortrait() {
        val logo = fixtureLogo()
        shoot("activated-brand-portrait") {
            ActivatedScreen(
                "测试项目", "东门入口 1 号屏", GatewayState.Online("s", now), false, lan, info("1080×1920"), now,
                brandLogo = logo, welcome = "欢迎来到测试园区", contentReady = true,
            )
        }
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun activatedBrandLandscape() {
        val logo = fixtureLogo()
        shoot("activated-brand-landscape") {
            ActivatedScreen(
                "测试项目", "东门入口 1 号屏", GatewayState.Online("s", now), false, lan, info("1920×1080"), now,
                brandLogo = logo, welcome = "欢迎来到测试园区", contentReady = true,
            )
        }
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun maintenancePinPortrait() = shoot("maintenance-pin-portrait") {
        MaintenanceScreen(true, "1234", unlocked = false, wrongPin = false, deviceOwner = true, info = info("1080×1920"), actions = maintenance)
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun maintenancePinLandscape() = shoot("maintenance-pin-landscape") {
        MaintenanceScreen(true, "12", unlocked = false, wrongPin = true, deviceOwner = true, info = info("1920×1080"), actions = maintenance)
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun maintenanceUnlockedLandscape() = shoot("maintenance-unlocked-landscape") {
        MaintenanceScreen(true, "", unlocked = true, wrongPin = false, deviceOwner = false, info = info("1920×1080"), actions = maintenance)
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun maintenanceUnlockedPortrait() = shoot("maintenance-unlocked-portrait") {
        MaintenanceScreen(true, "", unlocked = true, wrongPin = false, deviceOwner = false, info = info("1080×1920"), actions = maintenance)
    }

    /** 径印三版：浅底墨印（本主题）、深底反白印，各配顶栏 */
    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun brandMarks() = shoot("brand-marks") {
        Column(Modifier.fillMaxSize()) {
            Box(Modifier.background(TerminalTokens.Light.surfacePage).padding(TerminalTokens.Safe.edge)) {
                TerminalHeader("知径", "0.8.0 · 内容 v3")
            }
            TerminalTheme(colors = TerminalTokens.Dark) {
                Box(Modifier.background(TerminalTokens.Dark.surfacePage).padding(TerminalTokens.Safe.edge)) {
                    TerminalHeader("知径", "0.8.0 · 内容 v3")
                }
            }
        }
    }

    /** 内容更新轻提示叠在墨白页面上（导览里由 GuideHost 叠加，这里只看提示本身的样子） */
    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun updateNoticeLandscape() = shoot("update-notice-landscape") {
        Box(Modifier.fillMaxSize().background(TerminalTokens.Light.surfacePage)) {
            UpdateNotice("已更新到 v4")
        }
    }

    private companion object {
        const val PORTRAIT = "w1080dp-h1920dp-port-mdpi"
        const val LANDSCAPE = "w1920dp-h1080dp-land-mdpi"
    }
}
