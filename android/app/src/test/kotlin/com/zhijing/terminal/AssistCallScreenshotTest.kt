package com.zhijing.terminal

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import com.zhijing.core.assist.call.CallPhase
import com.zhijing.core.assist.call.CallState
import com.zhijing.core.assist.call.DegradeBy
import com.zhijing.core.assist.call.MediaPlan
import com.zhijing.core.generated.protocol.AssistSignalPayloadMedia
import com.zhijing.terminal.assist.call.AssistCallBadge
import com.zhijing.terminal.assist.call.CallStrings
import com.zhijing.terminal.ui.theme.TerminalTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * 通话标识（CI 产物 android-assist-call-*）：响铃提醒、通话中（朱砂标识）、弱网改语音。
 * 管理员画面小窗要 WebRTC 原生库，Robolectric 里不画（remote = null）。aarch64 沙箱跑不了 Robolectric 截图，交 CI。
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = AssistScreenshotTest.PORTRAIT)
class AssistCallScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private val video = MediaPlan(sendAudio = true, sendVideo = true, recvVideo = true)

    private fun shoot(name: String, state: CallState, s: CallStrings, onHangup: () -> Unit = {}) {
        compose.setContent {
            TerminalTheme {
                Box(Modifier.fillMaxSize()) {
                    AssistCallBadge(state, s, remote = null, egl = null, onHangup = onHangup, modifier = Modifier.align(Alignment.TopEnd))
                }
            }
        }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/android-assist-call-$name.png")
    }

    @Test
    fun ringing() = shoot("ringing-en", CallState(phase = CallPhase.RINGING), CallStrings.EN)

    @Test
    fun activeAndHangup() {
        var hung = 0
        shoot("active-zh", CallState(phase = CallPhase.ACTIVE, callId = "c", media = AssistSignalPayloadMedia.VIDEO, plan = video), CallStrings.ZH) { hung++ }
        compose.onNodeWithText("挂断").performClick()
        assertEquals(1, hung)
    }

    @Test
    fun degradedToVoice() = shoot(
        "degraded-ja",
        CallState(phase = CallPhase.ACTIVE, callId = "c", media = AssistSignalPayloadMedia.VIDEO, plan = video, degraded = DegradeBy.LOCAL),
        CallStrings.JA,
    )
}
