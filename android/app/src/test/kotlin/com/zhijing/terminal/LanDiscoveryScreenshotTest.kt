package com.zhijing.terminal

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import com.zhijing.core.server.LanDiscovery
import com.zhijing.core.server.LanProbe
import com.zhijing.core.server.LanService
import com.zhijing.terminal.kiosk.MaintenancePin
import com.zhijing.terminal.ui.screens.DiscoveryView
import com.zhijing.terminal.ui.screens.ServerSettingsScreen
import com.zhijing.terminal.ui.screens.ServerSettingsState
import com.zhijing.terminal.ui.theme.TerminalTheme
import kotlinx.coroutines.delay
import okhttp3.OkHttpClient
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * 局域网发现的三张状态（正在找 / 找到两张 / 一台没有）在竖屏与横屏各一张。
 * 竖屏 1080×1920（w540dp-h960dp-port-xhdpi）、横屏 1920×1080（w960dp-h540dp-land-xhdpi）；
 * 产物 build/outputs/roborazzi/lan-discovery-<档>-<状态>.png，record 模式：
 * `./gradlew :app:testDebugUnitTest -Proborazzi.test.record=true --tests 'com.zhijing.terminal.LanDiscoveryScreenshotTest'`
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LanDiscoveryScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private fun info(resolution: String) = TerminalInfo(
        model = "测试终端",
        androidRelease = "Android 15",
        resolution = resolution,
        appVersion = "0.8.0",
    )

    private fun state(finder: LanDiscovery) = MaintenancePin(ApplicationProvider.getApplicationContext()).let { pin ->
        pin.save("1234")
        ServerSettingsState(
            pinStore = pin,
            probe = com.zhijing.core.server.ServerHealthProbe(OkHttpClient(), timeoutMs = 1),
            applyAddress = { null },
            restoreDefaultAddress = { null },
            onSaved = {},
            finder = finder,
        ).also { state ->
            "1234".forEach(state::onDigit)
            state.onUnlock()
        }
    }

    private fun results() = LanDiscovery(
        browser = {
            listOf(
                LanService("游客中心", listOf("10.0.0.8"), 8443),
                LanService("北门服务中心", listOf("10.0.0.9"), 3000),
            )
        },
        probe = { base ->
            when (base) {
                "https://10.0.0.8:8443" -> 18L
                "http://10.0.0.9:3000" -> 42L
                else -> null
            }
        },
        candidates = { emptyList() },
    )

    private fun empty() = LanDiscovery(
        browser = { emptyList() },
        probe = { null },
        candidates = { emptyList() },
    )

    /** 已经找到两张、还在扫：界面停在「正在找 + 有结果」的中间态 */
    private fun partial() = LanDiscovery(
        browser = {
            listOf(
                LanService("游客中心", listOf("10.0.0.8"), 8443),
                LanService("北门服务中心", listOf("10.0.0.9"), 3000),
            )
        },
        probe = { base ->
            when (base) {
                "https://10.0.0.8:8443" -> 18L
                "http://10.0.0.9:3000" -> 42L
                else -> {
                    delay(Long.MAX_VALUE)
                    null
                }
            }
        },
        candidates = { listOf("http://10.0.0.99:3000") },
    )

    /** 一直卡在第一条探测上：界面停在「正在找」 */
    private fun searching() = LanDiscovery(
        browser = { listOf(LanService("游客中心", listOf("10.0.0.8"), 8443)) },
        probe = LanProbe { delay(Long.MAX_VALUE); null },
        candidates = { emptyList() },
    )

    private fun render(state: ServerSettingsState, resolution: String) {
        compose.setContent {
            TerminalTheme { ServerSettingsScreen(state, null, activated = false, info = info(resolution), onClose = {}) }
        }
    }

    private fun shootFile(name: String) = "build/outputs/roborazzi/lan-discovery-$name.png"

    private fun shotDone(name: String, state: ServerSettingsState, resolution: String) {
        render(state, resolution)
        compose.waitUntil(10_000) { state.discovery is DiscoveryView.Done }
        compose.waitForIdle()
        compose.mainClock.autoAdvance = false
        compose.mainClock.advanceTimeByFrame()
        compose.onRoot().captureRoboImage(shootFile(name))
    }

    private fun shotSearching(name: String, state: ServerSettingsState, resolution: String) {
        compose.mainClock.autoAdvance = false
        render(state, resolution)
        compose.mainClock.advanceTimeBy(500)
        compose.waitForIdle()
        compose.onRoot().captureRoboImage(shootFile(name))
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun portraitResults() = shotDone("portrait-results", state(results()), "1080×1920")

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun landscapeResults() = shotDone("landscape-results", state(results()), "1920×1080")

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun portraitPartial() = shotSearching("portrait-partial", state(partial()), "1080×1920")

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun landscapePartial() = shotSearching("landscape-partial", state(partial()), "1920×1080")

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun portraitEmpty() = shotDone("portrait-empty", state(empty()), "1080×1920")

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun landscapeEmpty() = shotDone("landscape-empty", state(empty()), "1920×1080")

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun portraitSearching() = shotSearching("portrait-searching", state(searching()), "1080×1920")

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun landscapeSearching() = shotSearching("landscape-searching", state(searching()), "1920×1080")

    private companion object {
        const val PORTRAIT = "w540dp-h960dp-port-xhdpi"
        const val LANDSCAPE = "w960dp-h540dp-land-xhdpi"
    }
}
