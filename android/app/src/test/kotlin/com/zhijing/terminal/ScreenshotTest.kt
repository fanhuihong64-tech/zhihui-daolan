package com.zhijing.terminal

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import com.zhijing.core.activation.ActivationState
import com.zhijing.core.device.DeviceCodeGenerator
import com.zhijing.core.device.DeviceIdentity
import com.zhijing.hal.DeviceHardware
import com.zhijing.hal.NetworkStatus
import com.zhijing.terminal.ui.screens.DeviceCodeScreen
import com.zhijing.terminal.ui.screens.NetworkGuideActions
import com.zhijing.terminal.ui.screens.NetworkGuideScreen
import com.zhijing.terminal.ui.screens.SplashScreen
import com.zhijing.terminal.ui.theme.TerminalTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.util.UUID
import kotlin.random.Random

/**
 * 竖屏 1080×1920、横屏 1920×1080 两种形态的截图（CI 产物 android-screens）。
 * 设备码由真实生成器按固定种子产生，保证截图稳定；终端信息取 Robolectric 环境的本机读数。
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private val identity = DeviceIdentity(
        deviceId = UUID(0x5A4A_0001_0000_0000L, 0x0000_0000_0000_0001L).toString(),
        deviceCode = DeviceCodeGenerator(Random(20261108)).next(),
    )

    private fun info(resolution: String) = DeviceHardware.current().let {
        TerminalInfo(model = it.displayName, androidRelease = "Android ${it.androidRelease}", resolution = resolution, appVersion = BuildConfig.VERSION_NAME)
    }

    private val noActions = NetworkGuideActions(openWifi = {}, openEthernet = {}, openCellular = {})

    private fun shoot(name: String, content: @androidx.compose.runtime.Composable () -> Unit) {
        compose.mainClock.autoAdvance = false
        compose.setContent { TerminalTheme { content() } }
        compose.mainClock.advanceTimeBy(1_000)
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/android-$name.png")
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun deviceCodePortrait() = shoot("device-code-portrait") {
        DeviceCodeScreen(identity, ActivationState.ServiceUnavailable, NetworkStatus.Offline, info("1080×1920"))
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun deviceCodeLandscape() = shoot("device-code-landscape") {
        DeviceCodeScreen(identity, ActivationState.ServiceUnavailable, NetworkStatus.Offline, info("1920×1080"))
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun networkGuidePortrait() = shoot("network-guide-portrait") {
        NetworkGuideScreen(NetworkStatus.Offline, info("1080×1920"), noActions)
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun networkGuideLandscape() = shoot("network-guide-landscape") {
        NetworkGuideScreen(NetworkStatus.Offline, info("1920×1080"), noActions)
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
        const val PORTRAIT = "w360dp-h640dp-port-xxhdpi"
        const val LANDSCAPE = "w640dp-h360dp-land-xxhdpi"
    }
}
