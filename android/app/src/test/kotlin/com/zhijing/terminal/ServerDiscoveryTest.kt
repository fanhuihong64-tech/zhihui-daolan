package com.zhijing.terminal

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.CompletableDeferred
import com.zhijing.core.server.LanDiscovery
import com.zhijing.core.server.LanProbe
import com.zhijing.core.server.LanService
import com.zhijing.core.server.LanServiceBrowser
import com.zhijing.core.server.ServerHealthProbe
import com.zhijing.terminal.kiosk.MaintenancePin
import com.zhijing.terminal.ui.screens.DiscoveryView
import com.zhijing.terminal.ui.screens.ServerSettingsScreen
import com.zhijing.terminal.ui.screens.ServerSettingsState
import com.zhijing.terminal.ui.theme.TerminalTheme
import okhttp3.OkHttpClient
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import java.util.concurrent.atomic.AtomicInteger

/**
 * 服务器设置里的局域网发现：没配地址时自动找、结果卡片点一张填进地址栏、一台没找到时给一句话与「手动输入」。
 * 发现用假实现；填进去之后走的是现有探针（这里把超时压到 1ms，测试机不连外网）。
 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [35])
class ServerDiscoveryTest {
    @get:Rule
    val compose = createComposeRule()

    private fun finder(services: List<LanService>, latencies: Map<String, Long>) = LanDiscovery(
        browser = LanServiceBrowser { services },
        probe = LanProbe { base -> latencies[base] },
        candidates = { emptyList() },
    )

    /** 维护密码已配置并解锁的服务器设置状态 */
    private fun state(finder: LanDiscovery?) = MaintenancePin(ApplicationProvider.getApplicationContext()).let { pin ->
        pin.save("1234")
        ServerSettingsState(
            pinStore = pin,
            probe = ServerHealthProbe(OkHttpClient(), timeoutMs = 1),
            applyAddress = { null },
            restoreDefaultAddress = { null },
            onSaved = {},
            finder = finder,
        ).also { state ->
            "1234".forEach(state::onDigit)
            state.onUnlock()
        }
    }

    private fun info() = TerminalInfo(
        model = "测试终端",
        androidRelease = "Android 15",
        resolution = "1080×1920",
        appVersion = "0.8.0",
    )

    @Test
    fun `没配地址时自动列出发现到的服务器 点一张填入地址`() {
        val state = state(
            finder(listOf(LanService("游客中心", listOf("10.0.0.8"), 8443)), mapOf("https://10.0.0.8:8443" to 18L)),
        )
        compose.setContent {
            TerminalTheme { ServerSettingsScreen(state, null, activated = false, info = info(), onClose = {}) }
        }
        compose.waitUntil(5_000) { state.discovery is DiscoveryView.Done }
        compose.onNodeWithText("局域网里的服务器").assertIsDisplayed()
        compose.onNodeWithText("游客中心").assertIsDisplayed()
        compose.onNodeWithText("18 ms").assertIsDisplayed()

        compose.onNodeWithText("游客中心").performClick()
        compose.waitForIdle()
        // 地址填进表单；校验照旧由模拟的短超时探针给出结果，不影响「填进去」这件事
        compose.onNodeWithText("https://10.0.0.8:8443").assertIsDisplayed()
        compose.onNodeWithText("新地址").assertIsDisplayed()
    }

    @Test
    fun `空状态点再找一次重新进入查找`() {
        val calls = AtomicInteger(0)
        val gate = CompletableDeferred<Unit>()
        val finder = LanDiscovery(
            browser = {
                if (calls.getAndIncrement() == 0) {
                    emptyList()
                } else {
                    gate.await()
                    emptyList()
                }
            },
            probe = { null },
            candidates = { emptyList() },
        )
        val state = state(finder)
        compose.setContent {
            TerminalTheme { ServerSettingsScreen(state, null, activated = false, info = info(), onClose = {}) }
        }
        compose.waitUntil(5_000) { state.discovery is DiscoveryView.Done }
        compose.onNodeWithText("再找一次").assertIsDisplayed().performClick()
        compose.waitUntil(5_000) { state.discovery is DiscoveryView.Searching }
        compose.onNodeWithText("正在同一网络里找服务器…").assertIsDisplayed()
        // 第二轮挂在假浏览上，收尾放行
        gate.complete(Unit)
    }

    @Test
    fun `一台没找到时说明原因 手动输入回到表单`() {
        val state = state(finder(emptyList(), emptyMap()))
        compose.setContent {
            TerminalTheme { ServerSettingsScreen(state, null, activated = false, info = info(), onClose = {}) }
        }
        compose.waitUntil(5_000) { state.discovery is DiscoveryView.Done }
        compose.onNodeWithText("这个网络里没找到知径服务器，可能不在同一网络，或服务器没开").assertIsDisplayed()

        compose.onNodeWithText("手动输入").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("新地址").assertIsDisplayed()
    }
}
