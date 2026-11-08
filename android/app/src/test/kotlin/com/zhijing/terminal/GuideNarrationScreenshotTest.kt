package com.zhijing.terminal

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import com.zhijing.core.content.FilePackageSource
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.ImportResult
import com.zhijing.core.content.PackageStore
import com.zhijing.core.content.PackageTrust
import com.zhijing.terminal.guide.GuideScreen
import com.zhijing.terminal.guide.GuideSession
import com.zhijing.terminal.guide.LocalNarration
import com.zhijing.terminal.guide.MapCamera
import com.zhijing.terminal.guide.NarrationPlayback
import com.zhijing.terminal.guide.NarrationState
import com.zhijing.terminal.guide.StaticNarration
import com.zhijing.terminal.ui.theme.TerminalTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * 详情页的多语言正文、封面图与讲解播放条（内容包 v1.1，CI 产物文件名 android-m3-narration-*）。
 *
 * 夹具 fixture-v11.zip 由 web/tools/package-build/src/fixture-v11.ts 生成：底图与点位名同 fixture-v1（底图上印着的地名），
 * 正文是为测试撰写的中性说明，讲解音频是 ffmpeg 测试音调，封面从测试底图裁出。走与终端相同的导入流程后再渲染；
 * 播放器换成固定状态（Robolectric 里不出声），其余与真机同一套界面。
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class GuideNarrationScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    @get:Rule
    val tmp = TemporaryFolder()

    // 2026-11-08 10:30 Asia/Shanghai
    private val now = 1_762_569_000_000L

    private fun content(): GuideContent {
        val zip = File(tmp.root, "fixture-v11.zip")
        zip.writeBytes(javaClass.classLoader!!.getResourceAsStream("fixture-v11.zip")!!.readBytes())
        val store = PackageStore(File(tmp.root, "content"), PackageTrust.parse(DEV_KEY))
        val result = store.importPackage(FilePackageSource(zip))
        assertTrue(result.toString(), result is ImportResult.Activated)
        return GuideContent(store.active()!!)
    }

    private fun hall(c: GuideContent) = c.pois.first { it.texts.first().title == "HALL B" }

    private fun shoot(name: String, lang: String, narration: (GuideContent) -> NarrationState) {
        val content = content()
        val session = GuideSession(content, now)
        session.lang = lang
        session.select(hall(content).id)
        val player = StaticNarration(narration(content))
        val camera = MapCamera(content.basemap.width.toDouble(), content.basemap.height.toDouble())
        compose.mainClock.autoAdvance = false
        compose.setContent {
            TerminalTheme {
                CompositionLocalProvider(LocalNarration provides player) { GuideScreen(content, session, camera, now) }
            }
        }
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(500)
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/android-m3-narration-$name.png")
    }

    /** 竖屏中文：正在放（1.2 / 3 秒，1.25 倍速），封面图 + 两段正文 */
    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun detailPlayingPortrait() = shoot("detail-portrait", "zh-Hans") { c ->
        NarrationState(key = "${hall(c).id}|zh-Hans", playing = true, positionMs = 1_200, durationMs = 3_000, speed = 1.25f)
    }

    /** 横屏韩文：正文回退日文、讲解回退英文并标注（暂停在开头） */
    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun detailFallbackLandscape() = shoot("detail-landscape-ko", "ko") { NarrationState() }

    /** 横屏英文：暂停在中途 */
    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun detailPausedLandscapeEnglish() = shoot("detail-landscape-en", "en") { c ->
        NarrationState(key = "${hall(c).id}|en", playing = false, positionMs = 2_100, durationMs = 3_000, speed = 1f)
    }

    @Test
    @Config(sdk = [35])
    fun speedCycleAndTrackSwitch() {
        assertEquals(1.25f, NarrationPlayback.nextSpeed(1f))
        assertEquals(0.75f, NarrationPlayback.nextSpeed(1.5f))
        assertEquals(1f, NarrationPlayback.nextSpeed(0.75f))
        val playing = NarrationState(key = "p1|zh-Hans", playing = true)
        assertEquals("p1|en", NarrationPlayback.switchedKey(playing, "p1", "p1|en"))
        assertNull(NarrationPlayback.switchedKey(playing, "p1", "p1|zh-Hans"))
        assertNull(NarrationPlayback.switchedKey(playing, "p2", "p2|en"))
        assertNull(NarrationPlayback.switchedKey(NarrationState(), "p1", "p1|en"))
    }

    private companion object {
        const val PORTRAIT = "w360dp-h640dp-port-xxhdpi"
        const val LANDSCAPE = "w640dp-h360dp-land-xxhdpi"
        const val DEV_KEY = "Nv263ZmDyXq+3XfBgUkbYoSnKZaj3T8JGvNJZxUPJ+A="
    }
}
