package com.zhijing.terminal

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import com.zhijing.core.assist.AssistCenter
import com.zhijing.core.assist.AudioPort
import com.zhijing.core.assist.CameraFacing
import com.zhijing.core.assist.CapabilityDetector
import com.zhijing.core.assist.CapabilityObservation
import com.zhijing.core.assist.MemoryAssistQueueStore
import com.zhijing.core.content.FilePackageSource
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.ImportResult
import com.zhijing.core.content.PackageStore
import com.zhijing.core.content.PackageTrust
import com.zhijing.core.generated.protocol.AssistAckPayload
import com.zhijing.core.generated.protocol.AssistHandling
import com.zhijing.core.generated.protocol.AssistReason
import com.zhijing.core.generated.protocol.AssistReplyPayload
import com.zhijing.core.generated.protocol.AssistStatus
import com.zhijing.terminal.assist.AssistBarButton
import com.zhijing.terminal.assist.AssistLayer
import com.zhijing.terminal.guide.GuideScreen
import com.zhijing.terminal.guide.GuideSession
import com.zhijing.terminal.guide.LocalNarration
import com.zhijing.terminal.guide.MapCamera
import com.zhijing.terminal.guide.StaticNarration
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
 * 现场求助（CI 产物文件名 android-assist-*）：首页顶栏求助按钮（第七件·6 起嵌入顶栏工具区）、选原因、已通知（语音档 · 身体不适显示 120）、
 * 断网排队（仅报警 · 显示救援电话）、文字档管理员回复。夹具 fixture-v12（有路网，没有 assist 时急救电话按 120）。
 * aarch64 沙箱跑不了 Robolectric 截图，交 CI。
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = AssistScreenshotTest.PORTRAIT)
class AssistScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    @get:Rule
    val tmp = TemporaryFolder()

    // 2026-11-08 10:30 Asia/Shanghai
    private val now = 1_762_569_000_000L

    private fun content(): GuideContent {
        val zip = File(tmp.root, "fixture-v12.zip")
        zip.writeBytes(javaClass.classLoader!!.getResourceAsStream("fixture-v12.zip")!!.readBytes())
        val store = PackageStore(File(tmp.root, "content"), PackageTrust.parse(DEV_KEY))
        val result = store.importPackage(FilePackageSource(zip))
        assertTrue(result.toString(), result is ImportResult.Activated)
        return GuideContent(store.active()!!)
    }

    private val voiceCaps = CapabilityDetector.detect(
        CapabilityObservation(inputs = listOf(AudioPort.USB_MIC), outputs = listOf(AudioPort.HDMI_OUT)),
        now,
    )
    private val textCaps = CapabilityDetector.detect(CapabilityObservation(cameras = listOf(CameraFacing.EXTERNAL)), now)

    private fun center(caps: com.zhijing.core.generated.protocol.DeviceCapabilities) =
        AssistCenter(MemoryAssistQueueStore(), { caps }, { now }, { "screenshot-local-1" })

    private fun shoot(name: String, lang: String, center: AssistCenter, before: () -> Unit = {}) {
        val content = content()
        val session = GuideSession(content, now)
        session.lang = lang
        val camera = MapCamera(content.basemap.width.toDouble(), content.basemap.height.toDouble())
        compose.mainClock.autoAdvance = false
        compose.setContent {
            TerminalTheme {
                CompositionLocalProvider(LocalNarration provides StaticNarration()) {
                    Box(Modifier.fillMaxSize()) {
                        // 与 GuideHost 相同的接线：选原因页状态上提，顶栏按钮与求助层共用
                        var choosing by remember { mutableStateOf(false) }
                        GuideScreen(content, session, camera, now, topBarAssist = { AssistBarButton(session) { choosing = true } })
                        AssistLayer(content, session, center, choosing, { choosing = it }, embeddedButton = true)
                    }
                }
            }
        }
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()
        before()
        compose.mainClock.advanceTimeBy(500)
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/android-assist-$name.png")
    }

    @Test
    fun homeShowsHelpButton() = shoot("button-zh", "zh-Hans", center(voiceCaps))

    @Test
    fun chooseReason() = shoot("reason-zh", "zh-Hans", center(voiceCaps)) {
        compose.onNodeWithText("求助").performClick()
        compose.mainClock.advanceTimeBy(300)
        compose.waitForIdle()
        compose.onNodeWithText("身体不适").performClick()
    }

    @Test
    fun unwellNotifiedShowsEmergencyPhone() {
        val c = center(voiceCaps)
        c.link = com.zhijing.core.assist.AssistLink { true }
        c.setOnline(true)
        c.raise(AssistReason.UNWELL, "zh-Hans")
        c.onAck(AssistAckPayload("screenshot-local-1", "0190f0e0-0000-7000-8000-000000000001", AssistStatus.PENDING, null, false, "2026-11-08T02:30:01Z"))
        shoot("unwell-voice-zh", "zh-Hans", c)
    }

    @Test
    fun offlineQueuedShowsPhones() {
        val c = center(voiceCaps)
        c.setOnline(false)
        c.raise(AssistReason.LOST, "en")
        shoot("offline-lost-en", "en", c)
    }

    @Test
    fun textTierShowsStaffReply() {
        val c = center(textCaps)
        c.link = com.zhijing.core.assist.AssistLink { true }
        c.setOnline(true)
        c.raise(AssistReason.DIRECTIONS, "ja")
        c.onAck(AssistAckPayload("screenshot-local-1", "0190f0e0-0000-7000-8000-000000000001", AssistStatus.HANDLING, AssistHandling.TEXT, false, "2026-11-08T02:30:01Z"))
        c.onReply(AssistReplyPayload("0190f0e0-0000-7000-8000-000000000001", "screenshot-local-1", "0190f0e0-0000-7000-8000-000000000002", "テスト文：その場でお待ちください", "2026-11-08T02:30:20Z"))
        shoot("text-reply-ja", "ja", c)
    }

    companion object {
        const val PORTRAIT = "w1080dp-h1920dp-port-mdpi"
        const val DEV_KEY = "Nv263ZmDyXq+3XfBgUkbYoSnKZaj3T8JGvNJZxUPJ+A="
    }
}
