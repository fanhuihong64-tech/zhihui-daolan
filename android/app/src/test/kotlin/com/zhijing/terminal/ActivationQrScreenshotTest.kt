package com.zhijing.terminal

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import com.zhijing.core.activation.ActivationUi
import com.zhijing.core.device.DeviceCodeGenerator
import com.zhijing.hal.DeviceHardware
import com.zhijing.terminal.ui.screens.ActivationCodeScreen
import com.zhijing.terminal.ui.screens.CodeFeedback
import com.zhijing.terminal.ui.screens.DeviceCodeScreen
import com.zhijing.terminal.ui.theme.TerminalTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.random.Random

/**
 * 激活页与输码页的截图（竖屏 1080×1920、横屏 1920×1080）：
 * 二维码 + 6 位短码、注册中、连接不稳、未配置服务器、输码空 / 满 6 / 展开到 12 / 输错 / 冷却，
 * 以及激活页的无字版。产物在 build/outputs/roborazzi/。
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ActivationQrScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private val code = DeviceCodeGenerator(Random(20261115)).next()
    private val now = 1_762_560_000_000L
    private val claimUrl = "https://zhijing.example/devices/claim?code=$code"
    private val waiting = ActivationUi.Waiting(
        deviceCode = code,
        claimUrl = claimUrl,
        rotatesAtMs = now + 9 * 60_000L,
    )
    private val issue = waiting.copy(connectionIssue = true)

    private fun info(resolution: String, content: String? = "v7") = DeviceHardware.current().let {
        TerminalInfo(
            model = it.displayName,
            androidRelease = "Android ${it.androidRelease}",
            resolution = resolution,
            appVersion = BuildConfig.VERSION_NAME,
            contentVersion = content,
        )
    }

    private fun shoot(name: String, content: @androidx.compose.runtime.Composable () -> Unit) {
        compose.mainClock.autoAdvance = false
        compose.setContent { TerminalTheme { content() } }
        compose.mainClock.advanceTimeBy(1_000)
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/android-$name.png")
    }

    // ── 激活页：二维码 + 短码 ────────────────────────────────

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun activationQrPortrait() = shoot("activate-qr-portrait") {
        DeviceCodeScreen(waiting, info("1080×1920"), now, onServerSettings = {}, onUseActivationCode = {})
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun activationQrLandscape() = shoot("activate-qr-landscape") {
        DeviceCodeScreen(waiting, info("1920×1080"), now, onServerSettings = {}, onUseActivationCode = {})
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun activationRegisteringPortrait() = shoot("activate-registering-portrait") {
        DeviceCodeScreen(ActivationUi.Registering, info("1080×1920"), now, onServerSettings = {}, onUseActivationCode = {})
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun activationConnectionIssuePortrait() = shoot("activate-connection-issue-portrait") {
        DeviceCodeScreen(issue, info("1080×1920"), now, onServerSettings = {}, onUseActivationCode = {})
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun activationConnectionIssueLandscape() = shoot("activate-connection-issue-landscape") {
        DeviceCodeScreen(issue, info("1920×1080"), now, onServerSettings = {}, onUseActivationCode = {})
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun activationRegisteringLandscape() = shoot("activate-registering-landscape") {
        DeviceCodeScreen(ActivationUi.Registering, info("1920×1080"), now, onServerSettings = {}, onUseActivationCode = {})
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun activationNoServerLandscape() = shoot("activate-no-server-landscape") {
        DeviceCodeScreen(ActivationUi.NotConfigured, info("1920×1080", content = null), now, onServerSettings = {}, onUseActivationCode = {})
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun activationNoServerPortrait() = shoot("activate-no-server-portrait") {
        DeviceCodeScreen(ActivationUi.NotConfigured, info("1080×1920", content = null), now, onServerSettings = {}, onUseActivationCode = {})
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun activationNoClaimUrlPortrait() = shoot("activate-no-claim-url-portrait") {
        DeviceCodeScreen(waiting.copy(claimUrl = null), info("1080×1920", content = null), now, onServerSettings = {}, onUseActivationCode = {})
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun activationNoClaimUrlLandscape() = shoot("activate-no-claim-url-landscape") {
        DeviceCodeScreen(waiting.copy(claimUrl = null), info("1920×1080", content = null), now, onServerSettings = {}, onUseActivationCode = {})
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun activationNoTextPortrait() = shoot("activate-no-text-portrait") {
        DeviceCodeScreen(waiting, info("1080×1920"), now, onServerSettings = {}, onUseActivationCode = {}, showText = false)
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun activationNoTextLandscape() = shoot("activate-no-text-landscape") {
        DeviceCodeScreen(waiting, info("1920×1080"), now, onServerSettings = {}, onUseActivationCode = {}, showText = false)
    }

    // ── 输码页：6 位起、可展开到 12 位 ────────────────────────

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun inputEmptyPortrait() = shoot("activate-input-empty-portrait") {
        ActivationCodeScreen("", null, false, now, info("1080×1920"), {}, {}, {}, {}, {})
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun inputEmptyLandscape() = shoot("activate-input-empty-landscape") {
        ActivationCodeScreen("", null, false, now, info("1920×1080"), {}, {}, {}, {}, {})
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun inputSixPortrait() = shoot("activate-input-six-portrait") {
        ActivationCodeScreen("ABC7KM", null, false, now, info("1080×1920"), {}, {}, {}, {}, {})
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun inputSixLandscape() = shoot("activate-input-six-landscape") {
        ActivationCodeScreen("ABC7KM", null, false, now, info("1920×1080"), {}, {}, {}, {}, {})
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun inputExpandedPortrait() = shoot("activate-input-expanded-portrait") {
        ActivationCodeScreen("ABC7KM2XHD", null, false, now, info("1080×1920"), {}, {}, {}, {}, {})
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun inputExpandedLandscape() = shoot("activate-input-expanded-landscape") {
        ActivationCodeScreen("ABC7KM2XHD9R", null, false, now, info("1920×1080"), {}, {}, {}, {}, {})
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun inputInvalidLandscape() = shoot("activate-input-invalid-landscape") {
        ActivationCodeScreen("ABC7KM", CodeFeedback.Invalid(3), false, now, info("1920×1080"), {}, {}, {}, {}, {})
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun inputInvalidPortrait() = shoot("activate-input-invalid-portrait") {
        ActivationCodeScreen("ABC7KM", CodeFeedback.Invalid(3), false, now, info("1080×1920"), {}, {}, {}, {}, {})
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun inputCooldownLandscape() = shoot("activate-input-cooldown-landscape") {
        ActivationCodeScreen("", CodeFeedback.Cooling(now + 9 * 60_000L + 42_000L), false, now, info("1920×1080"), {}, {}, {}, {}, {})
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun inputCooldownPortrait() = shoot("activate-input-cooldown-portrait") {
        ActivationCodeScreen("", CodeFeedback.Cooling(now + 9 * 60_000L + 42_000L), false, now, info("1080×1920"), {}, {}, {}, {}, {})
    }

    private companion object {
        const val PORTRAIT = "w1080dp-h1920dp-port-mdpi"
        const val LANDSCAPE = "w1920dp-h1080dp-land-mdpi"
    }
}
