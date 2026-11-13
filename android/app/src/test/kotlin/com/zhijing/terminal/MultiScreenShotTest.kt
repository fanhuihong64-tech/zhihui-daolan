package com.zhijing.terminal

import androidx.compose.runtime.Composable
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import com.zhijing.core.content.FilePackageSource
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.ImportResult
import com.zhijing.core.content.PackageStore
import com.zhijing.core.content.PackageTrust
import com.zhijing.core.server.ServerHealthProbe
import com.zhijing.hal.DeviceHardware
import com.zhijing.terminal.guide.GuideScreen
import com.zhijing.terminal.guide.GuideSession
import com.zhijing.terminal.guide.MapCamera
import com.zhijing.terminal.kiosk.MaintenancePin
import com.zhijing.terminal.ui.screens.ActivationCodeScreen
import com.zhijing.terminal.ui.screens.ServerSettingsScreen
import com.zhijing.terminal.ui.screens.ServerSettingsState
import com.zhijing.terminal.ui.theme.TerminalTheme
import okhttp3.OkHttpClient
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * 多分辨率截图回归（T10）：6 档设备 × 6 个画面，人工逐张过目。
 * 每档像素尺寸 ÷ 密度倍数 = dp：xhdpi ×2、xxxhdpi ×4、mdpi ×1；主题再把密度归一成 1 设计单位 = 短边像素 / 1080。
 * 画面：激活码页、服务器设置（PIN 门）、服务器设置（地址表单，含「恢复默认」）、
 * 导览主页、导航路线页（fixture-v12 有路网）、语言面板展开（fixture-v1 四语种）。
 * 产物 build/outputs/roborazzi/multi-<档>-<画面>.png，record 模式：
 * `./gradlew :app:testDebugUnitTest -Proborazzi.test.record=true --tests 'com.zhijing.terminal.MultiScreenShotTest'`
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MultiScreenShotTest {
    @get:Rule
    val compose = createComposeRule()

    @get:Rule
    val tmp = TemporaryFolder()

    // 2026-11-08 10:30 Asia/Shanghai
    private val now = 1_762_569_000_000L

    private fun imported(zip: String): GuideContent {
        val dir = tmp.newFolder()
        val zipFile = java.io.File(dir, zip)
        zipFile.writeBytes(javaClass.classLoader!!.getResourceAsStream(zip)!!.readBytes())
        val store = PackageStore(java.io.File(dir, "content"), PackageTrust.parse(DEV_KEY))
        val result = store.importPackage(FilePackageSource(zipFile))
        assertTrue(result.toString(), result is ImportResult.Activated)
        return GuideContent(store.active()!!)
    }

    private fun info(resolution: String) = DeviceHardware.current().let {
        TerminalInfo(
            model = it.displayName,
            androidRelease = "Android ${it.androidRelease}",
            resolution = resolution,
            appVersion = BuildConfig.VERSION_NAME,
        )
    }

    /** 服务器设置页夹具：维护密码已配置（1234）；entered 为已敲的位数，敲满四位即解锁 */
    private fun settingsState(entered: Int = 0): ServerSettingsState {
        val pinStore = MaintenancePin(ApplicationProvider.getApplicationContext())
        pinStore.save("1234")
        val state = ServerSettingsState(
            pinStore = pinStore,
            probe = ServerHealthProbe(OkHttpClient()),
            applyAddress = { null },
            restoreDefaultAddress = { null },
            onSaved = {},
        )
        "1234".take(entered).forEach(state::onDigit)
        if (entered >= 4) state.onUnlock()
        return state
    }

    private fun capture(name: String, content: @Composable () -> Unit) {
        compose.mainClock.autoAdvance = false
        compose.setContent { TerminalTheme { content() } }
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(500)
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/multi-$name.png")
    }

    private fun captureGuide(name: String, zip: String = "fixture-v1.zip", setup: (GuideContent, GuideSession) -> Unit) {
        val content = imported(zip)
        val session = GuideSession(content, now)
        setup(content, session)
        val camera = MapCamera(content.basemap.width.toDouble(), content.basemap.height.toDouble())
        capture(name) { GuideScreen(content, session, camera, now, flowPhase = 0.4f) }
    }

    private fun activation(device: String, res: String) = capture("$device-activation") {
        ActivationCodeScreen("Q7KM4P2XHD9R", null, false, now, info(res), {}, {}, {}, {}, {})
    }

    private fun settingsPin(device: String, res: String) = capture("$device-settings-pin") {
        ServerSettingsScreen(settingsState(entered = 2), null, activated = false, info = info(res), onClose = {})
    }

    private fun settingsAddress(device: String, res: String) = capture("$device-settings-address") {
        ServerSettingsScreen(
            settingsState(entered = 4),
            "https://zhijing.dynv6.net:8443",
            activated = true,
            info = info(res),
            onClose = {},
        )
    }

    private fun home(device: String) = captureGuide("$device-home") { _, _ -> }

    private fun route(device: String) = captureGuide("$device-route", "fixture-v12.zip") { c, s ->
        s.startNav(listOf(c.pois.first { it.texts.first().title == "HALL B" }.id), tour = false)
    }

    private fun language(device: String) = captureGuide("$device-language") { _, s ->
        s.langPanelOpen = true
    }

    // —— a：1080×1920 竖屏 xhdpi（常见竖式广告机）——

    @Test
    @Config(sdk = [35], qualifiers = A)
    fun aActivation() = activation("a", RES_A)

    @Test
    @Config(sdk = [35], qualifiers = A)
    fun aSettingsPin() = settingsPin("a", RES_A)

    @Test
    @Config(sdk = [35], qualifiers = A)
    fun aSettingsAddress() = settingsAddress("a", RES_A)

    @Test
    @Config(sdk = [35], qualifiers = A)
    fun aHome() = home("a")

    @Test
    @Config(sdk = [35], qualifiers = A)
    fun aRoute() = route("a")

    @Test
    @Config(sdk = [35], qualifiers = A)
    fun aLanguage() = language("a")

    // —— b：1920×1080 横屏 xhdpi（常见横屏广告机）——

    @Test
    @Config(sdk = [35], qualifiers = B)
    fun bActivation() = activation("b", RES_B)

    @Test
    @Config(sdk = [35], qualifiers = B)
    fun bSettingsPin() = settingsPin("b", RES_B)

    @Test
    @Config(sdk = [35], qualifiers = B)
    fun bSettingsAddress() = settingsAddress("b", RES_B)

    @Test
    @Config(sdk = [35], qualifiers = B)
    fun bHome() = home("b")

    @Test
    @Config(sdk = [35], qualifiers = B)
    fun bRoute() = route("b")

    @Test
    @Config(sdk = [35], qualifiers = B)
    fun bLanguage() = language("b")

    // —— c：3840×2160 横屏 xxxhdpi（4K 大屏）——

    @Test
    @Config(sdk = [35], qualifiers = C)
    fun cActivation() = activation("c", RES_C)

    @Test
    @Config(sdk = [35], qualifiers = C)
    fun cSettingsPin() = settingsPin("c", RES_C)

    @Test
    @Config(sdk = [35], qualifiers = C)
    fun cSettingsAddress() = settingsAddress("c", RES_C)

    @Test
    @Config(sdk = [35], qualifiers = C)
    fun cHome() = home("c")

    @Test
    @Config(sdk = [35], qualifiers = C)
    fun cRoute() = route("c")

    @Test
    @Config(sdk = [35], qualifiers = C)
    fun cLanguage() = language("c")

    // —— d：2160×3840 竖屏 xxxhdpi（4K 竖屏）——

    @Test
    @Config(sdk = [35], qualifiers = D)
    fun dActivation() = activation("d", RES_D)

    @Test
    @Config(sdk = [35], qualifiers = D)
    fun dSettingsPin() = settingsPin("d", RES_D)

    @Test
    @Config(sdk = [35], qualifiers = D)
    fun dSettingsAddress() = settingsAddress("d", RES_D)

    @Test
    @Config(sdk = [35], qualifiers = D)
    fun dHome() = home("d")

    @Test
    @Config(sdk = [35], qualifiers = D)
    fun dRoute() = route("d")

    @Test
    @Config(sdk = [35], qualifiers = D)
    fun dLanguage() = language("d")

    // —— e：1280×800 横屏 mdpi（低配小屏）——

    @Test
    @Config(sdk = [35], qualifiers = E)
    fun eActivation() = activation("e", RES_E)

    @Test
    @Config(sdk = [35], qualifiers = E)
    fun eSettingsPin() = settingsPin("e", RES_E)

    @Test
    @Config(sdk = [35], qualifiers = E)
    fun eSettingsAddress() = settingsAddress("e", RES_E)

    @Test
    @Config(sdk = [35], qualifiers = E)
    fun eHome() = home("e")

    @Test
    @Config(sdk = [35], qualifiers = E)
    fun eRoute() = route("e")

    @Test
    @Config(sdk = [35], qualifiers = E)
    fun eLanguage() = language("e")

    // —— f：800×1280 竖屏 mdpi——

    @Test
    @Config(sdk = [35], qualifiers = F)
    fun fActivation() = activation("f", RES_F)

    @Test
    @Config(sdk = [35], qualifiers = F)
    fun fSettingsPin() = settingsPin("f", RES_F)

    @Test
    @Config(sdk = [35], qualifiers = F)
    fun fSettingsAddress() = settingsAddress("f", RES_F)

    @Test
    @Config(sdk = [35], qualifiers = F)
    fun fHome() = home("f")

    @Test
    @Config(sdk = [35], qualifiers = F)
    fun fRoute() = route("f")

    @Test
    @Config(sdk = [35], qualifiers = F)
    fun fLanguage() = language("f")

    private companion object {
        // 每档像素尺寸 ÷ 密度倍数 = dp：xhdpi ×2、xxxhdpi ×4、mdpi ×1
        const val A = "w540dp-h960dp-port-xhdpi"
        const val B = "w960dp-h540dp-land-xhdpi"
        const val C = "w960dp-h540dp-land-xxxhdpi"
        const val D = "w540dp-h960dp-port-xxxhdpi"
        const val E = "w1280dp-h800dp-land-mdpi"
        const val F = "w800dp-h1280dp-port-mdpi"
        const val RES_A = "1080×1920"
        const val RES_B = "1920×1080"
        const val RES_C = "3840×2160"
        const val RES_D = "2160×3840"
        const val RES_E = "1280×800"
        const val RES_F = "800×1280"
        const val DEV_KEY = "Nv263ZmDyXq+3XfBgUkbYoSnKZaj3T8JGvNJZxUPJ+A="
    }
}
