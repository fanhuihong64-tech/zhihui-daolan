package com.zhijing.terminal

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import com.zhijing.core.content.FilePackageSource
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.ImportResult
import com.zhijing.core.content.PackageStore
import com.zhijing.core.content.PackageTrust
import com.zhijing.core.notice.RolloutNoticeView
import com.zhijing.terminal.guide.GuideScreen
import com.zhijing.terminal.guide.GuideSession
import com.zhijing.terminal.guide.GuideStrings
import com.zhijing.terminal.guide.MapCamera
import com.zhijing.terminal.guide.RolloutNoticeLayer
import com.zhijing.hal.DeviceHardware
import com.zhijing.terminal.ui.screens.MaintenanceActions
import com.zhijing.terminal.ui.screens.MaintenanceScreen
import com.zhijing.terminal.ui.theme.TerminalTheme
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * 下发提示条截图回归（T4，B3-5）：6 档屏幕 × 3 种提示（下载中 / 已就绪 / 已更新），外加屏保贴底与
 * 通话中的圆点两例，产物 build/outputs/roborazzi/rollout-<档>-<画面>.png，record 模式：
 * `./gradlew :app:testDebugUnitTest -Proborazzi.test.record=true --tests 'com.zhijing.terminal.RolloutNoticeScreenshotTest'`。
 *
 * 档位与 T10 一致：a 1080×1920 竖屏、b 1920×1080 横屏、c 3840×2160 横屏、d 2160×3840 竖屏、
 * e 1280×800 横屏、f 800×1280 竖屏。画面用真实导览主页（fixture-v1），提示条挂在顶栏下面。
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RolloutNoticeScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    @get:Rule
    val tmp = TemporaryFolder()

    private val now = 1_762_569_000_000L

    private fun content(): GuideContent {
        val dir = tmp.newFolder()
        val zip = File(dir, "fixture-v1.zip")
        zip.writeBytes(javaClass.classLoader!!.getResourceAsStream("fixture-v1.zip")!!.readBytes())
        val store = PackageStore(File(dir, "content"), PackageTrust.parse(DEV_KEY))
        val result = store.importPackage(FilePackageSource(zip))
        assertTrue(result.toString(), result is ImportResult.Activated)
        return GuideContent(store.active()!!)
    }

    private fun render(name: String, attract: Boolean = false, compact: Boolean = false, view: RolloutNoticeView) {
        val content = content()
        val session = GuideSession(content, now)
        if (attract) session.enterAttract()
        val camera = MapCamera(content.basemap.width.toDouble(), content.basemap.height.toDouble())
        compose.mainClock.autoAdvance = false
        compose.setContent {
            TerminalTheme {
                Box(Modifier.fillMaxSize()) {
                    GuideScreen(content, session, camera, now)
                    RolloutNoticeLayer(view, GuideStrings.of(session.lang), attract = attract, compact = compact)
                }
            }
        }
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(500)
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/rollout-$name.png")
    }

    /** 维护页（已解锁）：安静下发只在这里看得到 */
    private fun renderMaintenance(name: String, view: RolloutNoticeView, resolution: String = "1080×1920") {
        compose.mainClock.autoAdvance = false
        compose.setContent {
            TerminalTheme {
                MaintenanceScreen(
                    pinConfigured = true,
                    pin = "",
                    unlocked = true,
                    wrongPin = false,
                    deviceOwner = true,
                    info = info(resolution),
                    actions = MaintenanceActions(
                        onDigit = {},
                        onDelete = {},
                        onUnlock = {},
                        onWifi = {},
                        onSystemSettings = {},
                        onExitKiosk = {},
                        onClose = {},
                        onServerSettings = {},
                    ),
                    rolloutNotice = view,
                )
            }
        }
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/rollout-$name.png")
    }

    private fun info(resolution: String) = DeviceHardware.current().let {
        TerminalInfo(
            model = it.displayName,
            androidRelease = "Android ${it.androidRelease}",
            resolution = resolution,
            appVersion = BuildConfig.VERSION_NAME,
        )
    }

    private fun downloading(name: String) = render(
        "$name-downloading",
        view = RolloutNoticeView.Downloading(versionLabel = "ZJ1.3", quiet = false, percent = 42),
    )

    private fun ready(name: String) = render(
        "$name-ready",
        view = RolloutNoticeView.Ready(versionLabel = "ZJ1.3", quiet = false),
    )

    private fun done(name: String) = render(
        "$name-done",
        view = RolloutNoticeView.Done(versionLabel = "ZJ1.3", quiet = false),
    )

    // —— a：1080×1920 竖屏 xhdpi ——

    @Test
    @Config(sdk = [35], qualifiers = A)
    fun aDownloading() = downloading("a")

    @Test
    @Config(sdk = [35], qualifiers = A)
    fun aReady() = ready("a")

    @Test
    @Config(sdk = [35], qualifiers = A)
    fun aDone() = done("a")

    @Test
    @Config(sdk = [35], qualifiers = A)
    fun aStandbyBottom() = render(
        "a-standby-bottom",
        attract = true,
        view = RolloutNoticeView.Downloading("ZJ1.3", quiet = false, percent = 42),
    )

    @Test
    @Config(sdk = [35], qualifiers = A)
    fun aCompactDot() = render(
        "a-compact-dot",
        compact = true,
        view = RolloutNoticeView.Downloading("ZJ1.3", quiet = false, percent = 42),
    )

    @Test
    @Config(sdk = [35], qualifiers = A)
    fun aMaintenanceQuiet() = renderMaintenance(
        "a-maintenance-quiet",
        RolloutNoticeView.Downloading("ZJ1.3", quiet = true, percent = 42),
    )

    // —— b：1920×1080 横屏 xhdpi ——

    @Test
    @Config(sdk = [35], qualifiers = B)
    fun bDownloading() = downloading("b")

    @Test
    @Config(sdk = [35], qualifiers = B)
    fun bReady() = ready("b")

    @Test
    @Config(sdk = [35], qualifiers = B)
    fun bDone() = done("b")

    @Test
    @Config(sdk = [35], qualifiers = B)
    fun bMaintenanceFailed() = renderMaintenance(
        "b-maintenance-failed",
        RolloutNoticeView.Failed("ZJ1.3", quiet = true, errorKey = "DOWNLOAD_FAILED"),
        resolution = "1920×1080",
    )

    @Test
    @Config(sdk = [35], qualifiers = B)
    fun bStandbyBottom() = render(
        "b-standby-bottom",
        attract = true,
        view = RolloutNoticeView.Ready("ZJ1.3", quiet = false),
    )

    // —— c：3840×2160 横屏 xxxhdpi ——

    @Test
    @Config(sdk = [35], qualifiers = C)
    fun cDownloading() = downloading("c")

    @Test
    @Config(sdk = [35], qualifiers = C)
    fun cReady() = ready("c")

    @Test
    @Config(sdk = [35], qualifiers = C)
    fun cDone() = done("c")

    // —— d：2160×3840 竖屏 xxxhdpi ——

    @Test
    @Config(sdk = [35], qualifiers = D)
    fun dDownloading() = downloading("d")

    @Test
    @Config(sdk = [35], qualifiers = D)
    fun dReady() = ready("d")

    @Test
    @Config(sdk = [35], qualifiers = D)
    fun dDone() = done("d")

    // —— e：1280×800 横屏 mdpi ——

    @Test
    @Config(sdk = [35], qualifiers = E)
    fun eDownloading() = downloading("e")

    @Test
    @Config(sdk = [35], qualifiers = E)
    fun eReady() = ready("e")

    @Test
    @Config(sdk = [35], qualifiers = E)
    fun eDone() = done("e")

    // —— f：800×1280 竖屏 mdpi ——

    @Test
    @Config(sdk = [35], qualifiers = F)
    fun fDownloading() = downloading("f")

    @Test
    @Config(sdk = [35], qualifiers = F)
    fun fReady() = ready("f")

    @Test
    @Config(sdk = [35], qualifiers = F)
    fun fDone() = done("f")

    private companion object {
        const val A = "w540dp-h960dp-port-xhdpi"
        const val B = "w960dp-h540dp-land-xhdpi"
        const val C = "w960dp-h540dp-land-xxxhdpi"
        const val D = "w540dp-h960dp-port-xxxhdpi"
        const val E = "w1280dp-h800dp-land-mdpi"
        const val F = "w800dp-h1280dp-port-mdpi"
        const val DEV_KEY = "Nv263ZmDyXq+3XfBgUkbYoSnKZaj3T8JGvNJZxUPJ+A="
    }
}
