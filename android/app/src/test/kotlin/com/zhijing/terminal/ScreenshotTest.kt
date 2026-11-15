package com.zhijing.terminal

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import com.zhijing.core.activation.ActivationUi
import com.zhijing.core.device.DeviceCodeGenerator
import com.zhijing.core.gateway.GatewayState
import com.zhijing.hal.DeviceHardware
import com.zhijing.hal.NetworkStatus
import com.zhijing.hal.Transport
import com.zhijing.terminal.ui.screens.ActivatedScreen
import com.zhijing.terminal.ui.screens.ActivationCodeScreen
import com.zhijing.terminal.ui.screens.CodeFeedback
import com.zhijing.terminal.ui.screens.DeviceCodeScreen
import com.zhijing.terminal.ui.screens.NetworkGuideActions
import com.zhijing.terminal.ui.screens.NetworkGuideScreen
import com.zhijing.terminal.provisioning.HotspotState
import com.zhijing.terminal.provisioning.WifiNetwork
import com.zhijing.terminal.ui.components.LineTone
import com.zhijing.terminal.ui.components.StatusTone
import com.zhijing.terminal.ui.screens.ProvisionScreen
import com.zhijing.terminal.ui.screens.SplashScreen
import com.zhijing.terminal.ui.screens.UsbLine
import com.zhijing.terminal.ui.screens.WifiActions
import com.zhijing.terminal.ui.screens.WifiScreen
import com.zhijing.terminal.ui.screens.WifiUi
import com.zhijing.terminal.ui.theme.TerminalTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.random.Random

/**
 * 竖屏 1080×1920、横屏 1920×1080 两种形态的截图（CI 产物 android-screens）。
 * 设备码由真实生成器按固定种子产生；项目名、设备位名是测试夹具；终端信息取 Robolectric 环境的本机读数。
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private val code = DeviceCodeGenerator(Random(20261108)).next()
    private val now = 1_762_560_000_000L
    private val waiting = ActivationUi.Waiting(
        deviceCode = code,
        claimUrl = "https://zhijing.example/devices/claim?code=$code",
        rotatesAtMs = now + 9 * 60_000L,
    )
    private val lan = NetworkStatus(Transport.ETHERNET, online = true, validated = true, ipv4 = "192.168.1.20")

    private fun info(resolution: String) = DeviceHardware.current().let {
        TerminalInfo(model = it.displayName, androidRelease = "Android ${it.androidRelease}", resolution = resolution, appVersion = BuildConfig.VERSION_NAME)
    }

    private val noActions = NetworkGuideActions(openWifi = {}, openEthernet = {}, openCellular = {}, openScan = {}, checkUsb = {})
    private val usbWaiting = UsbLine("等待插入", null, StatusTone.NEUTRAL)

    // Wi‑Fi 页夹具：网络名是测试用的占位名
    private val wifiUi = WifiUi(
        networks = listOf(
            WifiNetwork("Zhijing-Test", 4, true),
            WifiNetwork("Zhijing-Test-5G", 3, true),
            WifiNetwork("Guest", 2, false),
            WifiNetwork("Office-2F", 1, true),
        ),
        scanNote = null,
        selected = "Zhijing-Test",
        password = "zhijing20",
        showPassword = false,
        upper = false,
        symbols = false,
        connecting = false,
        status = "这台终端不是 Device Owner：连接要经系统确认" to LineTone.NEUTRAL,
    )
    private val noWifi = WifiActions({}, {}, {}, {}, {}, {}, {}, {}, {})

    private fun shoot(name: String, content: @androidx.compose.runtime.Composable () -> Unit) {
        compose.mainClock.autoAdvance = false
        compose.setContent { TerminalTheme { content() } }
        compose.mainClock.advanceTimeBy(1_000)
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/android-$name.png")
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
    fun activationCooldownPortrait() = shoot("activation-cooldown-portrait") {
        ActivationCodeScreen("", CodeFeedback.Cooling(now + 9 * 60_000L + 42_000L), false, now, info("1080×1920"), {}, {}, {}, {}, {})
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun activatedPortrait() = shoot("activated-portrait") {
        ActivatedScreen("测试项目", "东门入口 1 号屏", GatewayState.Online("s", now), false, lan, info("1080×1920"), now)
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun activatedLandscape() = shoot("activated-landscape") {
        ActivatedScreen("测试项目", "东门入口 1 号屏", GatewayState.Reconnecting(2, now + 12_000L, "连接中断，正在重连"), false, lan, info("1920×1080"), now)
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun networkGuidePortrait() = shoot("network-guide-portrait") {
        NetworkGuideScreen(NetworkStatus.Offline, info("1080×1920"), noActions, usbWaiting)
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun networkGuideLandscape() = shoot("network-guide-landscape") {
        NetworkGuideScreen(NetworkStatus.Offline, info("1920×1080"), noActions, usbWaiting)
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun wifiPortrait() = shoot("wifi-keyboard-portrait") {
        WifiScreen(wifiUi, info("1080×1920"), noWifi)
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun wifiLandscape() = shoot("wifi-keyboard-landscape") {
        WifiScreen(wifiUi.copy(upper = true, showPassword = true), info("1920×1080"), noWifi)
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun provisionLandscape() = shoot("scan-provision-landscape") {
        ProvisionScreen(
            HotspotState.Ready("DIRECT-zj-7Q2K", "WIFI:T:WPA;S:DIRECT-zj-7Q2K;P:test-only-pass;;", "http://192.168.43.1:8899/"),
            info("1920×1080"),
            {},
            {},
        )
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun provisionPortrait() = shoot("scan-provision-portrait") {
        ProvisionScreen(
            HotspotState.Ready("DIRECT-zj-7Q2K", "WIFI:T:WPA;S:DIRECT-zj-7Q2K;P:test-only-pass;;", "http://192.168.43.1:8899/"),
            info("1080×1920"),
            {},
            {},
        )
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun splashPortrait() = shoot("splash-portrait") {
        SplashScreen(BuildConfig.VERSION_NAME, animate = false)
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun splashLandscape() = shoot("splash-landscape") {
        SplashScreen(BuildConfig.VERSION_NAME, animate = false)
    }

    private companion object {
        // xxhdpi（×3）：360×640 dp = 1080×1920 px；终端主题再按短边 1080 把 1 设计单位归一为 1 px
        const val PORTRAIT = "w1080dp-h1920dp-port-mdpi"
        const val LANDSCAPE = "w1920dp-h1080dp-land-mdpi"
    }
}
